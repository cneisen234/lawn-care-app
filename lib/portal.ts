// What a member's customer sees from the link in their email (plan.md Step 14): an invoice or a quote, opened without
// signing in. A link opens only what it was made for: its signature (portal-links.ts) and, for an invoice, the copy
// kept when it was emailed must match, and only once it's been sent. Every read is by the record's own member.

import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { clientInvoices, clientPayments, clients, invoiceLines, jobServices, jobs, members, properties, quoteRequests } from "@/lib/db/schema";
import { notifyChange } from "@/lib/pilot-light";
import { tokenHash, verifyPortalToken } from "@/lib/portal-links";
import { owed } from "@/lib/payments";

/** `id` and `chat`: the chat on their pages, theirs (plan.md Step 14c), only when they've turned it on. */
export type PortalMember = { id: string; businessName: string; logoUrl: string | null; email: string; phone: string | null; chat: boolean };

export const memberView = (m: typeof members.$inferSelect): PortalMember => ({
  id: m.id,
  businessName: m.businessName,
  logoUrl: m.logoUrl && /^https:\/\//.test(m.logoUrl) ? m.logoUrl : null,
  email: m.email,
  phone: m.phone,
  chat: m.customerChat !== "off",
});

export type PortalInvoice = {
  id: string;
  member: PortalMember;
  clientName: string | null;
  number: number;
  status: "due" | "overdue" | "paid" | "void";
  periodStart: string | null;
  periodEnd: string | null;
  dueOn: string | null;
  lines: { date: string | null; description: string; quantity: number; unitCents: number; amountCents: number }[];
  subtotalCents: number;
  taxRateBp: number;
  taxCents: number;
  totalCents: number;
  payments: { amountCents: number; refundedCents: number; paidAt: Date | null; method: string | null; refunded: boolean }[];
  owedCents: number;
  /** Paying online: something's owed, it's still open, and the member can take card payments. */
  canPay: boolean;
};

const STATUS: Record<string, PortalInvoice["status"]> = { sent: "due", overdue: "overdue", paid: "paid", void: "void" };

/** The invoice a link opens, or null when it isn't one this site emailed. */
export async function portalInvoice(token: string): Promise<PortalInvoice | null> {
  const id = verifyPortalToken("invoice", token);
  if (!id) return null;
  const [inv] = await db.select().from(clientInvoices).where(eq(clientInvoices.id, id)).limit(1);
  if (!inv || !(inv.status in STATUS) || inv.portalTokenHash !== tokenHash(token)) return null;
  const [m] = await db.select().from(members).where(eq(members.id, inv.memberId)).limit(1);
  if (!m) return null;
  const [client] = await db.select({ name: clients.name }).from(clients).where(and(eq(clients.id, inv.clientId), eq(clients.memberId, inv.memberId))).limit(1);
  const lines = await db
    .select()
    .from(invoiceLines)
    .where(and(eq(invoiceLines.invoiceId, inv.id), eq(invoiceLines.memberId, inv.memberId)))
    .orderBy(asc(invoiceLines.sortOrder), asc(invoiceLines.serviceDate));
  const payments = await db
    .select()
    .from(clientPayments)
    .where(and(eq(clientPayments.invoiceId, inv.id), eq(clientPayments.memberId, inv.memberId), inArray(clientPayments.status, ["succeeded", "refunded"])))
    .orderBy(asc(clientPayments.paidAt));
  const owedCents = inv.status === "void" ? 0 : await owed(inv);
  return {
    id: inv.id,
    member: memberView(m),
    clientName: client?.name ?? null,
    number: inv.number,
    status: STATUS[inv.status],
    periodStart: inv.periodStart,
    periodEnd: inv.periodEnd,
    dueOn: inv.dueOn,
    lines: lines.map((l) => ({ date: l.serviceDate, description: l.description, quantity: Number(l.quantity), unitCents: l.unitCents, amountCents: l.amountCents })),
    subtotalCents: inv.subtotalCents,
    taxRateBp: inv.taxRateBp,
    taxCents: inv.taxCents,
    totalCents: inv.totalCents,
    payments: payments.map((p) => ({ amountCents: p.amountCents, refundedCents: p.refundedCents, paidAt: p.paidAt, method: p.method, refunded: p.status === "refunded" })),
    owedCents,
    canPay: owedCents > 0 && (inv.status === "sent" || inv.status === "overdue") && m.payoutsEnabled && Boolean(m.stripeAccountId),
  };
}

// ---- Quotes (approved with an e-signature: the client types their full name and ticks "I approve") ----

export type PortalQuote = {
  id: string;
  member: PortalMember;
  clientName: string | null;
  address: string | null;
  status: "open" | "approved" | "declined";
  lines: { name: string; quantity: number; rateCents: number; amountCents: number }[];
  totalCents: number;
  signedName: string | null;
  answeredAt: Date | null;
};

const QUOTE_STATUS: Record<string, PortalQuote["status"]> = { quoted: "open", approved: "approved", declined: "declined" };

/** The quote a link opens (a job quoted with its price), or null when it isn't one. */
export async function portalQuote(token: string): Promise<PortalQuote | null> {
  const id = verifyPortalToken("quote", token);
  if (!id) return null;
  const [job] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
  if (!job || !(job.status in QUOTE_STATUS) || job.quoteCents === null) return null;
  const [m] = await db.select().from(members).where(eq(members.id, job.memberId)).limit(1);
  if (!m) return null;
  const [client] = await db.select({ name: clients.name }).from(clients).where(and(eq(clients.id, job.clientId), eq(clients.memberId, job.memberId))).limit(1);
  const [place] = job.propertyId ? await db.select({ address: properties.address }).from(properties).where(and(eq(properties.id, job.propertyId), eq(properties.memberId, job.memberId))).limit(1) : [];
  const lines = await db.select().from(jobServices).where(and(eq(jobServices.jobId, job.id), eq(jobServices.memberId, job.memberId))).orderBy(asc(jobServices.sortOrder));
  return {
    id: job.id,
    member: memberView(m),
    clientName: client?.name ?? null,
    address: place?.address ?? null,
    status: QUOTE_STATUS[job.status],
    lines: lines.map((l) => ({ name: l.name, quantity: Number(l.quantity), rateCents: l.rateCents, amountCents: l.amountCents })),
    totalCents: job.quoteCents,
    signedName: job.quoteSignedName,
    answeredAt: job.quoteAnsweredAt,
  };
}

/** The email a quote went to: copied onto the job, else its request's. */
async function quoteEmailOf(job: typeof jobs.$inferSelect): Promise<string | null> {
  if (job.clientEmail) return job.clientEmail;
  if (!job.quoteRequestId) return null;
  const [r] = await db.select({ email: quoteRequests.email }).from(quoteRequests).where(and(eq(quoteRequests.id, job.quoteRequestId), eq(quoteRequests.memberId, job.memberId))).limit(1);
  return r?.email ?? null;
}

/**
 * The client's answer, once (a second press, or a second tab, changes nothing): approved with their typed full name
 * as the signature (with the email it was sent to and the time), or declined. Pilot Light tells the member.
 */
export async function answerQuote(token: string, answer: { approve: true; name: string } | { approve: false }): Promise<"done" | "already" | "gone"> {
  const id = verifyPortalToken("quote", token);
  if (!id) return "gone";
  const [job] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
  if (!job || job.quoteCents === null) return "gone";
  const now = new Date();
  const set = answer.approve
    ? { status: "approved" as const, quoteSignedName: answer.name, quoteSignedEmail: await quoteEmailOf(job), quoteAnsweredAt: now, updatedAt: now }
    : { status: "declined" as const, quoteAnsweredAt: now, updatedAt: now };
  const done = await db
    .update(jobs)
    .set(set)
    .where(and(eq(jobs.id, job.id), eq(jobs.memberId, job.memberId), eq(jobs.status, "quoted")))
    .returning({ id: jobs.id });
  if (!done.length) return "already";
  await notifyChange({ type: answer.approve ? "quote.approved" : "quote.declined", ref: { table: "jobs", id: job.id }, key: `quote:${job.id}:${answer.approve ? "approved" : "declined"}` }).catch(() => {});
  return "done";
}
