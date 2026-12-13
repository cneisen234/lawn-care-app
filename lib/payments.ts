// Members getting paid by their clients (plan.md Step 13): Stripe's standard SaaS setup. Each member has their own
// Stripe account (Get paid: Stripe's hosted onboarding) and a client's payment is a direct charge on it, with no fee
// for the App. The site makes every Stripe call with the App's own key (lib/pilot-light/stripe.ts); Pilot Light
// refunds. Stripe's messages (webhooks for connected accounts) are the only thing that records a payment.
//
// Until the App's Stripe keys are in (gate M4), a stand-in plays Stripe's part so it can all be shown: Get paid
// opens the stand-in's setup page instead of Stripe's form, and an invoice is paid on the stand-in's card form. The
// stand-in sends this site the same signed messages Stripe would, so what it shows runs the real recording code
// below. It switches off by itself once the keys are in.
//
// Saved cards and autopay (plan.md Step 13b): a client may choose to save the card they pay with (off unless they turn
// it on). They become a Stripe customer on the member's own account and the card is kept there; this site keeps only
// which customer and card, and what to show. Autopay is the client's choice alone, made on their own pages.

import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { clientCards, clientInvoices, clientPayments, clients, members } from "@/lib/db/schema";
import { getPortalLinkSecret, getSiteUrl, getStripe } from "@/lib/env";
import {
  canTakePayments,
  chargeOnMemberAccount,
  getSavedCard,
  memberOnboardingLink,
  notifyChange,
  removeSavedCard,
  saveCustomer,
  stripeEvent,
  StripeCallError,
  type StripeEvent,
} from "@/lib/pilot-light";
import { pilotLight } from "@/lib/pilot-light/config";
import { portalToken } from "@/lib/portal-links";

/** Something the person sees, said plainly (a card declined with Stripe's own words, an invoice already paid). */
export class PaymentRefused extends Error {}

// ---- Get paid ----

/** Where Pilot Light may send a member back to: only Pilot Light's own address (never anywhere a link could name). */
export function pilotLightPage(url: unknown): string {
  const pl = pilotLight();
  if (typeof url !== "string" || !pl) throw new PaymentRefused("no page to come back to was given");
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new PaymentRefused("the page to come back to isn't an address");
  }
  if (u.origin !== new URL(pl.url).origin) throw new PaymentRefused("the page to come back to isn't Pilot Light's");
  return u.toString();
}

/**
 * A member's Get paid: their Stripe account (made on the first press, kept on their row) and where to send them to
 * finish it: Stripe's own form, or the stand-in's setup page before the App's keys are in.
 */
export async function startGetPaid(input: { memberId: string; returnUrl: unknown; refreshUrl: unknown }): Promise<string> {
  const returnUrl = pilotLightPage(input.returnUrl);
  const refreshUrl = pilotLightPage(input.refreshUrl);
  const [m] = await db.select().from(members).where(eq(members.id, input.memberId)).limit(1);
  if (!m) throw new PaymentRefused("this business couldn't be found");
  const stripe = getStripe();
  if (!stripe) {
    const accountId = m.stripeAccountId ?? `acct_demo${randomBytes(8).toString("hex")}`;
    if (!m.stripeAccountId) await db.update(members).set({ stripeAccountId: accountId, updatedAt: new Date() }).where(eq(members.id, m.id));
    return `${getSiteUrl()}/get-paid/${standInToken({ k: "get-paid", m: m.id, r: returnUrl })}`;
  }
  try {
    const link = await memberOnboardingLink(stripe.secretKey, { memberId: m.id, accountId: m.stripeAccountId, email: m.email, businessName: m.businessName, returnUrl, refreshUrl });
    if (link.accountId !== m.stripeAccountId) await db.update(members).set({ stripeAccountId: link.accountId, updatedAt: new Date() }).where(eq(members.id, m.id));
    return link.url;
  } catch (err) {
    if (err instanceof StripeCallError) throw new PaymentRefused(err.message);
    throw err;
  }
}

// ---- Paying an invoice (the client portal's Pay, Step 14) ----

/**
 * What's still owed on an invoice: its total less what's been paid. A refund doesn't put it back on the bill (the
 * money went back, but it still paid the invoice: Pilot Light's Invoicing rule, which marks it Paid the same way);
 * a voided payment doesn't count.
 */
export async function owed(inv: typeof clientInvoices.$inferSelect): Promise<number> {
  const [{ paid }] = await db
    .select({ paid: sql<number>`coalesce(sum(${clientPayments.amountCents}), 0)::int` })
    .from(clientPayments)
    .where(and(eq(clientPayments.invoiceId, inv.id), eq(clientPayments.memberId, inv.memberId), inArray(clientPayments.status, ["succeeded", "refunded"])));
  return Math.max(0, inv.totalCents - paid);
}

export type PaymentStart = { kind: "stripe"; publishableKey: string; account: string; amountCents: number } | { kind: "stand-in"; token: string; amountCents: number };

type Member = typeof members.$inferSelect & { stripeAccountId: string };
type Invoice = typeof clientInvoices.$inferSelect;

/** An invoice that can be paid by card now, its member, and what's owed (from the invoice itself, never the browser). */
async function payable(invoiceId: string): Promise<{ inv: Invoice; m: Member; amountCents: number }> {
  const [inv] = await db.select().from(clientInvoices).where(eq(clientInvoices.id, invoiceId)).limit(1);
  if (!inv || !["sent", "overdue"].includes(inv.status)) throw new PaymentRefused(inv?.status === "paid" ? "This invoice is already paid." : "This invoice can't be paid online.");
  const [m] = await db.select().from(members).where(eq(members.id, inv.memberId)).limit(1);
  if (!m?.stripeAccountId || !m.payoutsEnabled) throw new PaymentRefused("This invoice can't be paid online.");
  const amountCents = await owed(inv);
  if (amountCents <= 0) throw new PaymentRefused("This invoice is already paid.");
  return { inv, m: m as Member, amountCents };
}

/**
 * Start paying an invoice (its portal link already checked). With Stripe: its card form on the invoice's page, the
 * payment made when they press Pay (createCardPayment), once they've chosen whether to save the card. Before the keys:
 * the stand-in's card form.
 */
export async function startInvoicePayment(invoiceId: string): Promise<PaymentStart> {
  const { inv, m, amountCents } = await payable(invoiceId);
  const stripe = getStripe();
  if (!stripe) return { kind: "stand-in", token: standInToken({ k: "pay", m: m.id, i: inv.id }), amountCents };
  return { kind: "stripe", publishableKey: stripe.publishableKey, account: m.stripeAccountId, amountCents };
}

/** Stripe's card form, pressed: the payment for what's owed, the card kept for later when they chose to save it. */
export async function createCardPayment(invoiceId: string, save: boolean): Promise<{ clientSecret: string; amountCents: number }> {
  const { inv, m, amountCents } = await payable(invoiceId);
  const stripe = getStripe();
  if (!stripe) throw new PaymentRefused("This invoice can't be paid online.");
  try {
    const customer = save ? await customerFor(inv, m) : undefined;
    const pi = await chargeOnMemberAccount(stripe.secretKey, {
      account: m.stripeAccountId,
      amountCents,
      description: `Invoice #${inv.number} from ${m.businessName}`,
      receiptEmail: inv.clientEmail,
      metadata: { invoice_id: inv.id, member_id: m.id, ...(save ? { save_card: "1" } : {}) },
      customer,
      saveCard: save,
      // The same invoice, amount and choice: the same payment (a double press or a reload doesn't start a second one).
      idempotencyKey: `invoice-${inv.id}-${amountCents}-${save ? "save" : "once"}`,
    });
    return { clientSecret: pi.clientSecret, amountCents };
  } catch (err) {
    if (err instanceof StripeCallError) throw new PaymentRefused(err.message);
    throw err;
  }
}

// ---- Saved cards (plan.md Step 13b) ----

export type SavedCard = typeof clientCards.$inferSelect & { stripePaymentMethodId: string; label: string };

/** The client's saved card with this member, or null when they have none. */
export async function savedCardFor(memberId: string, clientId: string): Promise<SavedCard | null> {
  const [c] = await db
    .select()
    .from(clientCards)
    .where(and(eq(clientCards.memberId, memberId), eq(clientCards.clientId, clientId), isNotNull(clientCards.stripePaymentMethodId)))
    .limit(1);
  return c?.stripePaymentMethodId && c.label ? (c as SavedCard) : null;
}

/**
 * The client as a Stripe customer on the member's account, for a card they're saving: the one their saved card is on,
 * else a new one (kept here once the card is, by Stripe's message: a row exists only while a card is saved).
 */
async function customerFor(inv: Invoice, m: Member): Promise<string> {
  const [have] = await db.select({ customer: clientCards.stripeCustomerId }).from(clientCards).where(and(eq(clientCards.clientId, inv.clientId), eq(clientCards.memberId, inv.memberId))).limit(1);
  if (have) return have.customer;
  const [client] = await db.select({ name: clients.name, email: clients.email }).from(clients).where(and(eq(clients.id, inv.clientId), eq(clients.memberId, inv.memberId))).limit(1);
  const stripe = getStripe();
  const customer = stripe
    ? await saveCustomer(stripe.secretKey, {
        account: m.stripeAccountId,
        name: client?.name ?? null,
        email: inv.clientEmail ?? client?.email ?? null,
        metadata: { client_id: inv.clientId, member_id: inv.memberId },
        key: `${m.stripeAccountId}-${inv.clientId}`,
      })
    : `cus_demo${randomBytes(8).toString("hex")}`;
  return customer;
}

/** What a saved card is shown as: Stripe's own details, or the stand-in's card (its number's last four, kept in its id). */
async function cardDetails(account: string, paymentMethod: string): Promise<{ brand: string | null; last4: string | null; expMonth: number | null; expYear: number | null }> {
  const stripe = getStripe();
  if (!stripe) {
    const last4 = /^pm_demo_(\d{4})_/.exec(paymentMethod)?.[1] ?? null;
    return { brand: "visa", last4, expMonth: 12, expYear: new Date().getFullYear() + 4 };
  }
  const pm = await getSavedCard(stripe.secretKey, account, paymentMethod);
  return { brand: pm.card?.brand ?? null, last4: pm.card?.last4 ?? null, expMonth: pm.card?.exp_month ?? null, expYear: pm.card?.exp_year ?? null };
}

/** A card the client chose to save, paid with: kept as their card (the one before it removed from Stripe; autopay as it was). */
async function keepCard(input: { memberId: string; clientId: string; account: string; customer: string; paymentMethod: string }) {
  const [row] = await db.select().from(clientCards).where(and(eq(clientCards.clientId, input.clientId), eq(clientCards.memberId, input.memberId))).limit(1);
  if (row?.stripePaymentMethodId === input.paymentMethod) return;
  const card = { stripeCustomerId: input.customer, stripePaymentMethodId: input.paymentMethod, ...(await cardDetails(input.account, input.paymentMethod)) };
  if (row) await db.update(clientCards).set({ ...card, updatedAt: new Date() }).where(eq(clientCards.id, row.id));
  else await db.insert(clientCards).values({ memberId: input.memberId, clientId: input.clientId, ...card }).onConflictDoUpdate({ target: clientCards.clientId, set: { ...card, updatedAt: new Date() } });
  if (row?.stripePaymentMethodId) await forgetAtStripe(input.account, row.stripePaymentMethodId);
}

/** Removes a card at Stripe so it can't be charged again (already gone there is fine). */
async function forgetAtStripe(account: string, paymentMethod: string) {
  const stripe = getStripe();
  if (!stripe || paymentMethod.startsWith("pm_demo")) return;
  try {
    await removeSavedCard(stripe.secretKey, account, paymentMethod);
  } catch (err) {
    if (!(err instanceof StripeCallError) || err.status >= 500 || err.status === 0) throw err;
  }
}

/** The client removed their saved card: gone at Stripe, autopay off, and every autopay charge not yet made cancelled. */
export async function removeCard(memberId: string, clientId: string): Promise<void> {
  const [m] = await db.select({ account: members.stripeAccountId }).from(members).where(eq(members.id, memberId)).limit(1);
  const card = await savedCardFor(memberId, clientId);
  if (!card) return;
  if (m?.account) await forgetAtStripe(m.account, card.stripePaymentMethodId);
  await db.delete(clientCards).where(eq(clientCards.id, card.id));
  await cancelAutopay(memberId, clientId);
}

/** Autopay on or off: the client's choice alone. Off cancels every charge not yet made; on starts with the next invoice sent. */
export async function setAutopay(memberId: string, clientId: string, on: boolean): Promise<void> {
  const card = await savedCardFor(memberId, clientId);
  if (!card) throw new PaymentRefused("Save a card first: pay an invoice and turn on Save this card.");
  if (card.autopay !== on) await db.update(clientCards).set({ autopay: on, autopayChangedAt: new Date(), updatedAt: new Date() }).where(eq(clientCards.id, card.id));
  if (!on) await cancelAutopay(memberId, clientId);
}

/** Every autopay charge not yet made on this client's invoices, cancelled. */
async function cancelAutopay(memberId: string, clientId: string) {
  await db
    .update(clientInvoices)
    .set({ autopayOn: null, updatedAt: new Date() })
    .where(and(eq(clientInvoices.memberId, memberId), eq(clientInvoices.clientId, clientId), isNotNull(clientInvoices.autopayOn)));
}

/** "Don't autopay this invoice": this one's charge cancelled (they'll pay it themselves). */
export async function skipAutopay(invoiceId: string): Promise<void> {
  await db.update(clientInvoices).set({ autopayOn: null, updatedAt: new Date() }).where(and(eq(clientInvoices.id, invoiceId), inArray(clientInvoices.status, ["sent", "overdue"])));
}

/** The member's today (YYYY-MM-DD) on their own clock, moved by `days`. */
export function memberDay(timezone: string, days = 0): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The day an invoice being emailed now will be charged, when the client has autopay on: its due date, never sooner than
 * 3 days from now (so they can read it first, and skip it). Null when autopay is off or there's no card.
 */
export async function autopayDayFor(inv: Invoice, timezone: string): Promise<string | null> {
  const card = await savedCardFor(inv.memberId, inv.clientId);
  if (!card?.autopay) return null;
  const soonest = memberDay(timezone, 3);
  return inv.dueOn && inv.dueOn > soonest ? inv.dueOn : soonest;
}

export type SavedPay = { kind: "paid"; amountCents: number } | { kind: "confirm"; publishableKey: string; account: string; clientSecret: string; amountCents: number };

/** The stand-in's saved cards that decline when charged, in Stripe's words (Stripe's 4000 0000 0000 0341 behaves so). */
const STAND_IN_SAVED_DECLINES: Record<string, string> = { "0341": "Your card was declined." };

/** A charge to the client's saved card: by them on their invoice (one tap), or without them (autopay, the business). */
async function chargeSaved(inv: Invoice, m: Member, card: SavedCard, amountCents: number, opts: { offSession: boolean; why: "client" | "autopay" | "business" }): Promise<SavedPay> {
  const stripe = getStripe();
  const metadata = { invoice_id: inv.id, member_id: m.id, charged_by: opts.why };
  if (!stripe) {
    const declined = STAND_IN_SAVED_DECLINES[card.last4 ?? ""];
    if (declined) throw new PaymentRefused(declined);
    await standInSends("payment_intent.succeeded", m.stripeAccountId, {
      id: `pi_demo${randomBytes(8).toString("hex")}`,
      object: "payment_intent",
      amount: amountCents,
      amount_received: amountCents,
      currency: "usd",
      status: "succeeded",
      customer: card.stripeCustomerId,
      payment_method: card.stripePaymentMethodId,
      metadata,
    });
    return { kind: "paid", amountCents };
  }
  try {
    const pi = await chargeOnMemberAccount(stripe.secretKey, {
      account: m.stripeAccountId,
      amountCents,
      description: `Invoice #${inv.number} from ${m.businessName}`,
      // Without them there, this site emails the receipt itself (saying which card and why); Stripe's would be a second.
      receiptEmail: opts.offSession ? null : inv.clientEmail,
      metadata,
      customer: card.stripeCustomerId,
      paymentMethod: card.stripePaymentMethodId,
      offSession: opts.offSession,
      idempotencyKey: `${opts.why}-${inv.id}-${amountCents}-${card.stripePaymentMethodId}`,
    });
    if (pi.status === "succeeded") return { kind: "paid", amountCents };
    // Their bank wants them to confirm it (only ever asked of them on their own invoice; never without them).
    if (pi.status === "requires_action" && !opts.offSession) return { kind: "confirm", publishableKey: stripe.publishableKey, account: m.stripeAccountId, clientSecret: pi.clientSecret, amountCents };
    throw new PaymentRefused(opts.offSession ? "The card's bank wants the customer to confirm this payment themselves." : "The payment didn't go through.");
  } catch (err) {
    if (err instanceof StripeCallError) throw new PaymentRefused(err.message);
    throw err;
  }
}

/** The client's one tap on their invoice: what's owed, charged to their saved card. */
export async function payWithSavedCard(invoiceId: string): Promise<SavedPay> {
  const { inv, m, amountCents } = await payable(invoiceId);
  const card = await savedCardFor(inv.memberId, inv.clientId);
  if (!card) throw new PaymentRefused("There's no saved card. Pay with a card instead.");
  return chargeSaved(inv, m, card, amountCents, { offSession: false, why: "client" });
}

/**
 * Without the client there: autopay on its day, or the business's "Charge card on file". What's owed, charged to the
 * card they saved. Returns what was charged and to which card (for the receipt the caller emails); a decline is a
 * PaymentRefused in Stripe's words.
 */
export async function chargeCardOnFile(invoiceId: string, why: "autopay" | "business"): Promise<{ amountCents: number; card: string }> {
  const { inv, m, amountCents } = await payable(invoiceId);
  const card = await savedCardFor(inv.memberId, inv.clientId);
  if (!card) throw new PaymentRefused("there's no card on file for this customer");
  if (why === "autopay" && !card.autopay) throw new PaymentRefused("this customer turned autopay off");
  await chargeSaved(inv, m, card, amountCents, { offSession: true, why });
  return { amountCents, card: card.label };
}

// ---- Stripe's messages ----

/** The secret Stripe's messages are signed with: the App's endpoint's, or the stand-in's own before the keys are in. */
function signingSecret(): string {
  return getStripe()?.webhookSecret ?? createHmac("sha256", getPortalLinkSecret()).update("stand-in:stripe-messages").digest("hex");
}

/** One message from Stripe (or the stand-in): checked, then recorded. Safe to receive twice. */
export async function receiveStripeMessage(body: string, signature: string | null): Promise<{ status: number; message: string }> {
  const event = stripeEvent(signature, body, signingSecret());
  if (!event) return { status: 400, message: "not signed by Stripe" };
  if (!event.account) return { status: 200, message: "not about a member's account" };
  if (event.type === "account.updated") await accountUpdated(event);
  else if (event.type === "payment_intent.succeeded") await paymentSucceeded(event);
  else if (event.type === "charge.refunded") await chargeRefunded(event);
  return { status: 200, message: "received" };
}

/** Stripe's verdict on a member's account: whether it can take card payments now. */
async function accountUpdated(e: StripeEvent) {
  const ready = canTakePayments(e.data.object as { charges_enabled: boolean });
  await db.update(members).set({ payoutsEnabled: ready, updatedAt: new Date() }).where(eq(members.stripeAccountId, e.account!));
}

/** A client paid: the payment recorded once, on the invoice it names, only if it's that member's own account. */
async function paymentSucceeded(e: StripeEvent) {
  const pi = e.data.object as { id: string; amount_received?: number; amount?: number; metadata?: Record<string, string>; customer?: string | null; payment_method?: string | null };
  const invoiceId = pi.metadata?.invoice_id;
  const memberId = pi.metadata?.member_id;
  if (!invoiceId || !memberId) return;
  const [m] = await db.select({ account: members.stripeAccountId }).from(members).where(eq(members.id, memberId)).limit(1);
  if (!m || m.account !== e.account) return; // not this member's account: never recorded
  const [inv] = await db.select().from(clientInvoices).where(and(eq(clientInvoices.id, invoiceId), eq(clientInvoices.memberId, memberId))).limit(1);
  if (!inv) return;
  const amountCents = pi.amount_received || pi.amount || 0;
  if (amountCents <= 0) return;
  const added = await db
    .insert(clientPayments)
    .values({ memberId, invoiceId, stripePaymentIntent: pi.id, stripeAccountId: e.account!, amountCents, status: "succeeded", paidAt: new Date() })
    .onConflictDoNothing({ target: clientPayments.stripePaymentIntent })
    .returning({ id: clientPayments.id });
  if (!added.length) return; // already recorded
  // They chose to save the card they paid with (Step 13b): kept as their card on file.
  if (pi.metadata?.save_card === "1" && pi.customer && pi.payment_method) {
    await keepCard({ memberId, clientId: inv.clientId, account: e.account!, customer: pi.customer, paymentMethod: pi.payment_method });
  }
  // Pilot Light's Invoicing marks the invoice paid once its payments cover it (card and by hand alike, one rule): look now.
  await notifyChange({ type: "payment.received", ref: { table: "client_payments", id: added[0].id }, key: `payment:${pi.id}` }).catch(() => {});
}

/** A refund (made in Pilot Light, or in the member's own Stripe): what's been refunded on that payment. */
async function chargeRefunded(e: StripeEvent) {
  const charge = e.data.object as { payment_intent?: string; amount?: number; amount_refunded?: number };
  if (!charge.payment_intent) return;
  const refunded = Math.max(0, charge.amount_refunded ?? 0);
  await db
    .update(clientPayments)
    .set({
      refundedCents: sql`least(${refunded}, ${clientPayments.amountCents})`,
      status: sql`case when ${refunded} >= ${clientPayments.amountCents} then 'refunded'::payment_status else ${clientPayments.status} end`,
      updatedAt: new Date(),
    })
    .where(and(eq(clientPayments.stripePaymentIntent, charge.payment_intent), eq(clientPayments.stripeAccountId, e.account!)));
}

// ---- The stand-in (before the App's Stripe keys are in) ----

type StandIn = { k: "get-paid"; m: string; r: string } | { k: "pay"; m: string; i: string };

const standInSig = (payload: string) => createHmac("sha256", getPortalLinkSecret()).update(`stand-in:${payload}`).digest("base64url").slice(0, 32);

/** A signed, 30-minute link to a stand-in page (it can't be made up or pointed at another member or invoice). */
function standInToken(t: StandIn): string {
  const payload = Buffer.from(JSON.stringify({ ...t, x: Date.now() + 30 * 60_000 })).toString("base64url");
  return `${payload}.${standInSig(payload)}`;
}

/** The stand-in page's link, checked: null when it isn't one this site made, or it's expired. */
export function readStandIn<K extends StandIn["k"]>(token: string, kind: K): Extract<StandIn, { k: K }> | null {
  if (getStripe()) return null; // real Stripe is in: the stand-in is off
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(standInSig(payload));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const t = JSON.parse(Buffer.from(payload, "base64url").toString()) as StandIn & { x: number };
    return t.k === kind && t.x > Date.now() ? (t as unknown as Extract<StandIn, { k: K }>) : null;
  } catch {
    return null;
  }
}

/** The stand-in sends what Stripe would: signed the same way, received by the same code. */
async function standInSends(type: string, account: string, object: Record<string, unknown>) {
  const body = JSON.stringify({ id: `evt_demo${randomBytes(8).toString("hex")}`, object: "event", type, account, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", signingSecret()).update(`${t}.${body}`).digest("hex");
  const r = await receiveStripeMessage(body, `t=${t},v1=${v1}`);
  if (r.status !== 200) throw new Error(`The stand-in's message wasn't accepted: ${r.message}`);
}

/** The stand-in's setup page, finished: the member's account can take payments, as Stripe would say it. */
export async function finishStandInGetPaid(token: string): Promise<string> {
  const t = readStandIn(token, "get-paid");
  if (!t) throw new PaymentRefused("This link has expired. Go back and press Get paid again.");
  const [m] = await db.select({ account: members.stripeAccountId }).from(members).where(eq(members.id, t.m)).limit(1);
  if (!m?.account) throw new PaymentRefused("This link has expired. Go back and press Get paid again.");
  await standInSends("account.updated", m.account, { id: m.account, object: "account", charges_enabled: true, payouts_enabled: true, details_submitted: true });
  return t.r;
}

/** Stripe's own test cards and its own words for each: 4242… pays; its decline cards decline. */
const TEST_CARDS: Record<string, string | null> = {
  "4242424242424242": null,
  "4000000000000002": "Your card was declined.",
  "4000000000009995": "Your card has insufficient funds.",
  "4000000000000069": "Your card has expired.",
  "4000000000000127": "Your card's security code is incorrect.",
};

/**
 * The stand-in's card form, paid: Stripe's decline wording for its decline cards, else the payment as Stripe would
 * report it. `save`: they turned on "Save this card", so it's kept on their customer, as Stripe would.
 */
export async function finishStandInPayment(token: string, cardNumber: string, save: boolean): Promise<{ amountCents: number }> {
  const t = readStandIn(token, "pay");
  if (!t) throw new PaymentRefused("This page has expired. Go back to the invoice and press Pay again.");
  const card = cardNumber.replace(/\D/g, "");
  if (!(card in TEST_CARDS)) throw new PaymentRefused("Your card number is incorrect.");
  if (TEST_CARDS[card]) throw new PaymentRefused(TEST_CARDS[card]!);
  const { inv, m, amountCents } = await payable(t.i);
  if (m.id !== t.m) throw new PaymentRefused("This invoice can't be paid online.");
  const customer = save ? await customerFor(inv, m) : null;
  await standInSends("payment_intent.succeeded", m.stripeAccountId, {
    id: `pi_demo${randomBytes(8).toString("hex")}`,
    object: "payment_intent",
    amount: amountCents,
    amount_received: amountCents,
    currency: "usd",
    status: "succeeded",
    customer,
    payment_method: `pm_demo_${card.slice(-4)}_${randomBytes(6).toString("hex")}`,
    metadata: { invoice_id: t.i, member_id: t.m, ...(save ? { save_card: "1" } : {}) },
  });
  return { amountCents };
}

/** What the stand-in's setup page shows: the business it's for (null when the link isn't good). */
export async function standInGetPaidView(token: string): Promise<{ businessName: string } | null> {
  const t = readStandIn(token, "get-paid");
  if (!t) return null;
  const [m] = await db.select({ businessName: members.businessName }).from(members).where(eq(members.id, t.m)).limit(1);
  return m ?? null;
}

/** What the stand-in's card form shows: whose invoice, which, and what's owed on it now (null when the link isn't good). */
export async function standInPayView(token: string): Promise<{ businessName: string; number: number; totalCents: number; amountCents: number; invoiceHref: string; savedCard: string | null } | null> {
  const t = readStandIn(token, "pay");
  if (!t) return null;
  const [inv] = await db.select().from(clientInvoices).where(and(eq(clientInvoices.id, t.i), eq(clientInvoices.memberId, t.m))).limit(1);
  const [m] = await db.select({ businessName: members.businessName }).from(members).where(eq(members.id, t.m)).limit(1);
  if (!inv || !m) return null;
  const card = await savedCardFor(inv.memberId, inv.clientId);
  return { businessName: m.businessName, number: inv.number, totalCents: inv.totalCents, amountCents: await owed(inv), invoiceHref: `/invoice/${portalToken("invoice", inv.id)}`, savedCard: card?.label ?? null };
}
