// What a member's customer sees from the link in their email (plan.md Step 14): an invoice or a quote, opened without
// signing in. A link opens only what it was made for: its signature (portal-links.ts) and, for an invoice, the copy
// kept when it was emailed must match, and only once it's been sent. Every read is by the record's own member.

import "server-only";
import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { clientInvoices, clientPayments, clients, invoiceLines, jobPhotos, jobServices, jobs, members, properties, quoteRequests } from "@/lib/db/schema";
import { notifyChange } from "@/lib/pilot-light";
import { portalToken, tokenHash, verifyPortalToken } from "@/lib/portal-links";
import { owed, savedCardFor } from "@/lib/payments";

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
  /** Before and after photos the member chose to show on it ("Show on invoice"), by visit, before first. */
  photos: { url: string; kind: "before" | "after"; date: string | null }[];
  /** Paying online: something's owed, it's still open, and the member can take card payments. */
  canPay: boolean;
  /** Their history's link (their visits and invoices with this member). */
  historyToken: string;
  /** Their saved card ("Visa ending 4242"), offered in one tap, when it can be paid online (plan.md Step 13b). */
  savedCard: string | null;
  /** The day autopay charges their saved card for this one (YYYY-MM-DD), until it's paid or they skip it. */
  autopayOn: string | null;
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
  const canPay = owedCents > 0 && (inv.status === "sent" || inv.status === "overdue") && m.payoutsEnabled && Boolean(m.stripeAccountId);
  const card = await savedCardFor(inv.memberId, inv.clientId);
  // Photos of the visits on it that the member marked "Show on invoice" (Josh: before and after pictures on an invoice
  // when the client asks for them).
  const jobIds = [...new Set(lines.map((l) => l.jobId).filter((x): x is string => Boolean(x)))];
  const photos = jobIds.length
    ? await db
        .select({ url: jobPhotos.imageUrl, kind: jobPhotos.kind, date: jobs.scheduledFor })
        .from(jobPhotos)
        .innerJoin(jobs, and(eq(jobs.id, jobPhotos.jobId), eq(jobs.memberId, jobPhotos.memberId)))
        .where(and(eq(jobPhotos.memberId, inv.memberId), inArray(jobPhotos.jobId, jobIds), eq(jobPhotos.onInvoice, true)))
        .orderBy(asc(jobs.scheduledFor), asc(jobPhotos.kind), asc(jobPhotos.createdAt))
    : [];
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
    photos: photos.filter((p) => /^https:\/\//.test(p.url)),
    canPay,
    historyToken: portalToken("client", inv.clientId),
    savedCard: canPay ? (card?.label ?? null) : null,
    autopayOn: canPay && card?.autopay ? inv.autopayOn : null,
  };
}

// ---- A client's history (Josh's feature 11: clients view their history): their visits and the invoices they were
// emailed, with one member. Linked from an invoice they opened; it opens only for a client who's been emailed one.

export type PortalHistory = {
  member: PortalMember;
  clientName: string;
  invoices: { number: number; status: PortalInvoice["status"]; periodStart: string | null; periodEnd: string | null; dueOn: string | null; totalCents: number; owedCents: number; token: string }[];
  visits: { date: string; address: string | null; services: string[] }[];
  /** Their saved card with this member (plan.md Step 13b): what it is, when it expires, and whether autopay is on. */
  card: { label: string; expires: string | null; autopay: boolean } | null;
};

/** The client a history link is for (its member too), or null when it isn't one this site made. */
export async function portalClient(token: string): Promise<{ id: string; memberId: string } | null> {
  const id = verifyPortalToken("client", token);
  if (!id) return null;
  const [client] = await db.select({ id: clients.id, memberId: clients.memberId }).from(clients).where(eq(clients.id, id)).limit(1);
  return client ?? null;
}

/** The history a link opens, or null when it isn't one. Newest first: the last 24 visits and 24 invoices. */
export async function portalHistory(token: string): Promise<PortalHistory | null> {
  const id = verifyPortalToken("client", token);
  if (!id) return null;
  const [client] = await db.select().from(clients).where(eq(clients.id, id)).limit(1);
  if (!client) return null;
  // Only invoices they were emailed (each has its working link), never a draft or one still being reviewed.
  const invs = await db
    .select()
    .from(clientInvoices)
    .where(and(eq(clientInvoices.clientId, client.id), eq(clientInvoices.memberId, client.memberId), isNotNull(clientInvoices.portalTokenHash), inArray(clientInvoices.status, ["sent", "overdue", "paid", "void"])))
    .orderBy(desc(clientInvoices.number))
    .limit(24);
  if (!invs.length) return null;
  const [m] = await db.select().from(members).where(eq(members.id, client.memberId)).limit(1);
  if (!m) return null;
  const card = await savedCardFor(client.memberId, client.id);
  const done = await db
    .select({ id: jobs.id, date: jobs.scheduledFor, address: properties.address })
    .from(jobs)
    .leftJoin(properties, and(eq(properties.id, jobs.propertyId), eq(properties.memberId, jobs.memberId)))
    .where(and(eq(jobs.clientId, client.id), eq(jobs.memberId, client.memberId), inArray(jobs.status, ["done", "invoiced"]), isNotNull(jobs.scheduledFor)))
    .orderBy(desc(jobs.scheduledFor))
    .limit(24);
  const lines = done.length
    ? await db
        .select({ jobId: jobServices.jobId, name: jobServices.name })
        .from(jobServices)
        .where(and(eq(jobServices.memberId, client.memberId), inArray(jobServices.jobId, done.map((j) => j.id))))
        .orderBy(asc(jobServices.sortOrder))
    : [];
  return {
    member: memberView(m),
    clientName: client.name,
    invoices: await Promise.all(
      invs.map(async (inv) => ({
        number: inv.number,
        status: STATUS[inv.status],
        periodStart: inv.periodStart,
        periodEnd: inv.periodEnd,
        dueOn: inv.dueOn,
        totalCents: inv.totalCents,
        owedCents: inv.status === "void" ? 0 : await owed(inv),
        token: portalToken("invoice", inv.id),
      })),
    ),
    visits: done.map((j) => ({ date: j.date!, address: j.address, services: lines.filter((l) => l.jobId === j.id).map((l) => l.name) })),
    card: card ? { label: card.label, expires: card.expMonth && card.expYear ? `${String(card.expMonth).padStart(2, "0")}/${card.expYear}` : null, autopay: card.autopay } : null,
  };
}

// ---- Quotes (approved with an e-signature: the client types their full name and ticks "I approve") ----

export type PortalQuote = {
  id: string;
  member: PortalMember;
  clientName: string | null;
  address: string | null;
  status: "open" | "approved" | "declined";
  /** `pricing`: per hour, per visit, or per 1,000 sq ft (the quantity is then the square feet). */
  lines: { name: string; pricing: "hourly" | "per_visit" | "per_sqft"; quantity: number; rateCents: number; amountCents: number }[];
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
    lines: lines.map((l) => ({ name: l.name, pricing: l.pricing, quantity: Number(l.quantity), rateCents: l.rateCents, amountCents: l.amountCents })),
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
