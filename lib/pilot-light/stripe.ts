// A SaaS site's members getting paid by their own customers (lawn-care-app/plan.md Step 13;
// docs/site-conventions.md, "Members' payments"). Stripe Connect, Stripe's standard SaaS setup:
// each member has their own Stripe account (the full Stripe Dashboard; they pay Stripe's fees;
// Stripe handles identity checks and losses), made through Stripe's hosted onboarding, and a
// customer's payment is a DIRECT CHARGE on it: it lands in the member's balance, under their
// name, and its refunds and disputes are theirs. The site makes every call with its own Stripe
// key; there is no platform fee on any charge. Pilot Light refunds (its Stripe connector, as
// the member's account).
//
// Also a SaaS product's own subscriptions (lawn-care-app/plan.md Step 21): Stripe's own payment page (Checkout)
// for a new member's plan, on the product's own Stripe account.
//
// Also the ONE copy of Stripe's webhook signature check: Pilot Light's own Stripe webhooks use
// it too (lib/payments/stripe/webhook.ts). Standalone: only Node's crypto and fetch.

import { createHmac, timingSafeEqual } from "node:crypto";

const BASE = "https://api.stripe.com/v1";

/** Stripe said no, or couldn't be reached. `message` is Stripe's own words (a card decline's reason included). */
export class StripeCallError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Stripe's error code (card_declined, expired_card…), when it gave one. */
    readonly code: string | null,
  ) {
    super(message);
    this.name = "StripeCallError";
  }
}

type Params = Record<string, string | number | boolean | undefined | Record<string, string | number | boolean | Record<string, string | boolean>>>;

/** Stripe's form encoding, nested keys included (controller[fees][payer]=account). */
function form(params: Params, prefix = "", out = new URLSearchParams()): URLSearchParams {
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") form(v as Params, key, out);
    else out.append(key, String(v));
  }
  return out;
}

async function stripe<T>(secretKey: string, path: string, params: Params, opts: { account?: string; idempotencyKey?: string; method?: "GET" | "POST" } = {}): Promise<T> {
  const method = opts.method ?? "POST";
  const body = form(params).toString();
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}${method === "GET" && body ? `?${body}` : ""}`, {
      method,
      headers: {
        authorization: `Bearer ${secretKey}`,
        "content-type": "application/x-www-form-urlencoded",
        ...(opts.account ? { "stripe-account": opts.account } : {}),
        ...(opts.idempotencyKey ? { "idempotency-key": opts.idempotencyKey } : {}),
      },
      ...(method === "POST" ? { body } : {}),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new StripeCallError("Stripe didn't answer. Try again in a moment.", 0, null);
  }
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: string; decline_code?: string } };
  if (res.ok) return json;
  throw new StripeCallError(json.error?.message ?? `Stripe answered ${res.status}.`, res.status, json.error?.decline_code ?? json.error?.code ?? null);
}

/** A member's Stripe account, as far as getting paid goes. */
export type MemberStripeAccount = { id: string; charges_enabled: boolean; payouts_enabled: boolean; details_submitted: boolean };

/** Stripe's own flags: the account can take card payments (Stripe has what it needs to charge). */
export const canTakePayments = (a: Pick<MemberStripeAccount, "charges_enabled">) => a.charges_enabled === true;

/**
 * "Get paid": the member's Stripe account (made once, on their first press) and a fresh link to Stripe's own
 * onboarding form (identity and bank; single use, valid a few minutes, so made on each press). What they've
 * already given Stripe is never asked again. `memberId` makes a double press make ONE account.
 */
export async function memberOnboardingLink(
  secretKey: string,
  input: { memberId: string; accountId: string | null; email: string | null; businessName: string | null; returnUrl: string; refreshUrl: string },
): Promise<{ accountId: string; url: string }> {
  const accountId =
    input.accountId ??
    (
      await stripe<{ id: string }>(
        secretKey,
        "/accounts",
        {
          // Stripe's standard SaaS setup (its defaults, stated so they never drift): the member's own full Stripe
          // Dashboard, the member pays Stripe's fees, Stripe handles losses and collects what the law requires.
          controller: { stripe_dashboard: { type: "full" }, fees: { payer: "account" }, losses: { payments: "stripe" }, requirement_collection: "stripe" },
          capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
          email: input.email ?? undefined,
          business_profile: input.businessName ? { name: input.businessName } : undefined,
          metadata: { member_id: input.memberId },
        },
        { idempotencyKey: `member-account-${input.memberId}` },
      )
    ).id;
  const link = await stripe<{ url: string }>(secretKey, "/account_links", { account: accountId, type: "account_onboarding", refresh_url: input.refreshUrl, return_url: input.returnUrl });
  return { accountId, url: link.url };
}

/** The member's account as Stripe has it now (after onboarding, or to check it). */
export const getMemberAccount = (secretKey: string, accountId: string) => stripe<MemberStripeAccount>(secretKey, `/accounts/${encodeURIComponent(accountId)}`, {}, { method: "GET" });

/**
 * A customer's payment to a member: a direct charge on the member's own account, no platform fee. The amount is
 * the caller's, read from its own records (never from the browser). Stripe's Payment Element finishes it in the
 * customer's browser (Stripe.js with the site's publishable key and `stripeAccount` = this account), with Stripe's
 * own card checks, 3-D Secure and decline reasons. `idempotencyKey` (e.g. the invoice and its amount) makes a
 * repeat of the same request the same payment.
 */
export async function chargeOnMemberAccount(
  secretKey: string,
  input: {
    account: string;
    amountCents: number;
    currency?: string;
    description: string;
    receiptEmail: string | null;
    metadata: Record<string, string>;
    idempotencyKey: string;
    /** The customer on the member's account (saveCustomer) the payment is for: needed to save the card, or to use a saved one. */
    customer?: string;
    /** The customer chose to save the card they pay with, for later payments made without them there (autopay). */
    saveCard?: boolean;
    /**
     * A saved card, charged now: by the customer on their invoice (one tap; their bank may still ask them to confirm,
     * status "requires_action"), or with `offSession` without them there (autopay, the member's "Charge card on file").
     */
    paymentMethod?: string;
    offSession?: boolean;
  },
): Promise<{ id: string; clientSecret: string; status: string }> {
  if (!Number.isInteger(input.amountCents) || input.amountCents < 50) throw new StripeCallError("The amount is too small to pay by card.", 400, "amount_too_small");
  const charging = Boolean(input.paymentMethod);
  const pi = await stripe<{ id: string; client_secret: string; status: string }>(
    secretKey,
    "/payment_intents",
    {
      amount: input.amountCents,
      currency: input.currency ?? "usd",
      // A saved card is named; otherwise Stripe's Payment Element offers what the account takes.
      ...(input.paymentMethod ? { payment_method: input.paymentMethod, payment_method_types: { 0: "card" } } : { automatic_payment_methods: { enabled: true } }),
      customer: input.customer,
      setup_future_usage: input.saveCard ? "off_session" : undefined,
      // A saved card is charged at once (a decline comes back as an error); off-session when the customer isn't there.
      confirm: charging ? true : undefined,
      off_session: charging && input.offSession ? true : undefined,
      description: input.description.slice(0, 1000),
      receipt_email: input.receiptEmail ?? undefined,
      metadata: input.metadata,
    },
    { account: input.account, idempotencyKey: input.idempotencyKey },
  );
  return { id: pi.id, clientSecret: pi.client_secret, status: pi.status };
}

/**
 * A member's customer as a Stripe customer on the member's own account (lawn-care-app/plan.md Step 13b), so a card
 * they choose to save is kept there. `key`: the site's own id for them, so a double press makes ONE customer.
 */
export async function saveCustomer(secretKey: string, input: { account: string; name: string | null; email: string | null; metadata: Record<string, string>; key: string }): Promise<string> {
  const c = await stripe<{ id: string }>(
    secretKey,
    "/customers",
    { name: input.name ?? undefined, email: input.email ?? undefined, metadata: input.metadata },
    { account: input.account, idempotencyKey: `customer-${input.key}` },
  );
  return c.id;
}

/** A saved card, as Stripe has it: what to show ("Visa ending 4242", its expiry). Never the card number. */
export type SavedCard = { id: string; card?: { brand?: string; last4?: string; exp_month?: number; exp_year?: number } };

export const getSavedCard = (secretKey: string, account: string, paymentMethod: string) =>
  stripe<SavedCard>(secretKey, `/payment_methods/${encodeURIComponent(paymentMethod)}`, {}, { account, method: "GET" });

/** Removes a saved card from its customer on the member's account: it can't be charged again. */
export async function removeSavedCard(secretKey: string, account: string, paymentMethod: string): Promise<void> {
  await stripe(secretKey, `/payment_methods/${encodeURIComponent(paymentMethod)}/detach`, {}, { account });
}

// ---- A SaaS product's subscriptions (Step 21) ----

/**
 * A new member's subscription: Stripe's own payment page (Checkout) for one plan (a price id from the site's own
 * settings, never from the browser), on the product's own Stripe account. What they told the sign-up form rides
 * along as metadata on the session and its subscription, so Stripe's messages carry it to the site's webhook,
 * which writes their member row only once they've paid. A free trial, if any, is set on the price in Stripe.
 */
export async function startSubscriptionCheckout(
  secretKey: string,
  input: { priceId: string; metadata: Record<string, string>; successUrl: string; cancelUrl: string } & ({ email: string } | { customer: string }),
): Promise<{ id: string; url: string }> {
  const session = await stripe<{ id: string; url: string | null }>(secretKey, "/checkout/sessions", {
    mode: "subscription",
    line_items: { "0": { price: input.priceId, quantity: "1" } },
    // A new member: the email they signed up with. A returning one (renewing): their own customer in Stripe.
    ...("customer" in input ? { customer: input.customer } : { customer_email: input.email }),
    metadata: input.metadata,
    subscription_data: { metadata: input.metadata },
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
  });
  if (!session.url) throw new StripeCallError("Stripe didn't give a payment page.", 502, null);
  return { id: session.id, url: session.url };
}

/**
 * Stripe's own billing page (the customer portal) for one customer: their card, receipts, plan and cancelling, as
 * set in Stripe's settings. Single use and short-lived, so made on each press; `returnUrl` is where its back link goes.
 */
export async function billingPortal(secretKey: string, input: { customer: string; returnUrl: string }): Promise<string> {
  const session = await stripe<{ url: string }>(secretKey, "/billing_portal/sessions", { customer: input.customer, return_url: input.returnUrl });
  return session.url;
}

/** A subscription as Stripe has it now: who, its state, its plan and when the paid-for time runs out. */
export type SubscriptionNow = { id: string; customer: string; status: string; priceId: string | null; currentPeriodEnd: Date | null };

type StripeSubscription = {
  id: string;
  customer: string | { id: string };
  status: string;
  current_period_end?: number;
  items?: { data?: { price?: { id?: string }; current_period_end?: number }[] };
};

/**
 * A subscription's current state, read from Stripe rather than taken from a message: Stripe may send its messages
 * out of order or more than once, and the current state is right whichever arrives. (The period's end sits on the
 * subscription in Stripe's older API versions and on its item in newer ones.)
 */
export async function getSubscription(secretKey: string, id: string): Promise<SubscriptionNow> {
  const sub = await stripe<StripeSubscription>(secretKey, `/subscriptions/${encodeURIComponent(id)}`, {}, { method: "GET" });
  const item = sub.items?.data?.[0];
  const end = sub.current_period_end ?? item?.current_period_end;
  return { id: sub.id, customer: typeof sub.customer === "string" ? sub.customer : sub.customer.id, status: sub.status, priceId: item?.price?.id ?? null, currentPeriodEnd: end ? new Date(end * 1000) : null };
}

/** One plan as Stripe has it: its product's name and its recurring price. Never written into a site's code. */
export type SubscriptionPlan = { id: string; name: string; amountCents: number; currency: string; interval: "day" | "week" | "month" | "year"; intervalCount: number };

type StripePrice = { id: string; active: boolean; unit_amount: number | null; currency: string; recurring: { interval: SubscriptionPlan["interval"]; interval_count: number } | null; product: { name?: string } | string };

/**
 * The site's plans, read from Stripe in the order given (for a choice on the sign-up page). A price that's been
 * archived, isn't recurring or has no fixed amount is left out, since Checkout couldn't sell it.
 */
export async function subscriptionPlans(secretKey: string, priceIds: string[]): Promise<SubscriptionPlan[]> {
  const prices = await Promise.all(priceIds.map((id) => stripe<StripePrice>(secretKey, `/prices/${encodeURIComponent(id)}`, { expand: { "0": "product" } }, { method: "GET" })));
  return prices.flatMap((p) =>
    p.active && p.recurring && p.unit_amount != null && typeof p.product === "object" && p.product.name
      ? [{ id: p.id, name: p.product.name, amountCents: p.unit_amount, currency: p.currency, interval: p.recurring.interval, intervalCount: p.recurring.interval_count }]
      : [],
  );
}

// ---- Stripe's webhook signature ----

const TOLERANCE_S = 300;

/**
 * Stripe signed this body with the endpoint's signing secret: `Stripe-Signature: t=<time>,v1=<hex>`, HMAC-SHA256
 * over "<time>.<raw body>". Older than 5 minutes is refused, so a captured request can't be replayed later.
 */
export function signedByStripe(header: string | null, body: string, secret: string, now = Date.now()): boolean {
  if (!header) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const given = parts.filter(([k]) => k === "v1").map(([, v]) => v ?? "");
  if (!Number.isFinite(t) || !given.length || Math.abs(now / 1000 - t) > TOLERANCE_S) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${body}`).digest("hex"));
  return given.some((g) => {
    const b = Buffer.from(g);
    return b.length === expected.length && timingSafeEqual(b, expected);
  });
}

/** A Stripe event (v1), with the member's account it happened on (`account`, on a Connect endpoint). */
export type StripeEvent = { id: string; type: string; account?: string; data: { object: Record<string, unknown> & { id?: string; object?: string } } };

/** The event, if Stripe signed it; null otherwise (answer 400 and do nothing). */
export function stripeEvent(header: string | null, body: string, secret: string): StripeEvent | null {
  if (!signedByStripe(header, body, secret)) return null;
  try {
    const e = JSON.parse(body) as StripeEvent;
    return e && typeof e.id === "string" && typeof e.type === "string" && e.data?.object ? e : null;
  } catch {
    return null;
  }
}
