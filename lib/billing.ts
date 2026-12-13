// A member's billing (plan.md Step 21, Part 3): Stripe's own billing page for their subscription (their card,
// receipts, plan, cancelling), and renewing one that's ended. Two ways in:
//
//  - Signed in to Pilot Light: Settings → Billing, or the past-due banner. Pilot Light asks this site as that member
//    (the `billing` site action) and opens the page this answers.
//  - Not able to sign in (canceled, or past due for more than 30 days): the site's Billing page emails a link to
//    the member's own sign-in email, which works for 30 minutes. It opens Stripe's billing page, or for an ended
//    subscription the renew page (their plan, then Stripe's payment page; Stripe's message then brings their
//    account back: lib/subscriptions.ts).
//
// Only for members with a subscription in Stripe (a comped member, or one added by hand, has nothing to manage).
// Off until the subscription settings exist (gate M10): then none of it exists.

import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, count, eq, gt, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { billingLinkSends, members } from "@/lib/db/schema";
import { sendEmail } from "@/lib/email/send";
import { billingLinkEmail } from "@/lib/email/templates";
import { getPortalLinkSecret, getSignup, getSiteUrl } from "@/lib/env";
import { pilotLight } from "@/lib/pilot-light/config";
import { billingPortal, startSubscriptionCheckout } from "@/lib/pilot-light/stripe";
import { passesRecaptcha } from "@/lib/recaptcha";
import { site } from "@/lib/site";
import { planFor } from "@/lib/signup";

export const LINK_MINUTES = 30;
/** Billing links emailed to one member a day, at most (Step 22b): enough to ask again, never enough to flood their inbox. */
const LINKS_PER_DAY = 3;

type Member = typeof members.$inferSelect;

/** A member who has billing to manage: a customer in Stripe, not comped, not turned off. */
const hasBilling = (m: Member | undefined): m is Member & { stripeCustomerId: string } => Boolean(m && m.stripeCustomerId && !m.comped && m.status === "active");

// ---- The emailed link ----

const sign = (memberId: string, expires: number) => createHmac("sha256", getPortalLinkSecret()).update(`billing:${memberId}.${expires}`).digest("base64url").slice(0, 32);

/** "<member id>.<expires, in seconds>.<signature>": can't be made up, pointed at another member, or used late. */
export function billingToken(memberId: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + LINK_MINUTES * 60;
  return `${memberId}.${expires}.${sign(memberId, expires)}`;
}

/** The member a link opens, or null when it isn't one this site made, or it's expired. */
export async function memberForLink(token: string): Promise<(Member & { stripeCustomerId: string }) | null> {
  if (!getSignup()) return null;
  const [id, exp, sig] = token.split(".");
  const expires = Number(exp);
  if (!id || !sig || sig.length !== 32 || !Number.isInteger(expires) || expires * 1000 < Date.now()) return null;
  const expected = Buffer.from(sign(id, expires));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [m] = await db.select().from(members).where(eq(members.id, id)).limit(1);
  return hasBilling(m) ? m : null;
}

/**
 * Billing page → their email: a link, if that email is a member's with billing. The answer is the same either way
 * ("sent"), so the page never tells anyone who's a member; only Google's bot check can refuse. Past a few a day for
 * the same member, nothing more is sent (and the answer is still "sent").
 */
export async function sendBillingLink(rawEmail: string, recaptcha: string | null): Promise<"sent" | "bot" | "closed"> {
  if (!getSignup()) return "closed";
  if (!(await passesRecaptcha(recaptcha, "billing"))) return "bot";
  const email = rawEmail.trim().toLowerCase();
  const [m] = await db.select().from(members).where(and(sql`lower(${members.email}) = ${email}`, isNotNull(members.stripeCustomerId))).limit(1);
  if (!hasBilling(m)) return "sent";
  const [sent] = await db
    .select({ n: count() })
    .from(billingLinkSends)
    .where(and(eq(billingLinkSends.memberId, m.id), gt(billingLinkSends.createdAt, sql`now() - interval '1 day'`)));
  if (sent.n >= LINKS_PER_DAY) return "sent";
  await db.insert(billingLinkSends).values({ memberId: m.id });
  const link = `${getSiteUrl()}/billing/open?t=${encodeURIComponent(billingToken(m.id))}`;
  try {
    await sendEmail({ kind: "other", to: { email: m.email, name: m.contactName }, fromName: site.name, replyTo: null, ...billingLinkEmail(link, LINK_MINUTES) });
  } catch (err) {
    console.error(`[billing] The billing link to a member couldn't be sent: ${(err as Error).message}`);
  }
  return "sent";
}

// ---- Stripe's billing page, and renewing ----

/** Stripe's billing page for this member; `back` is where its back link goes. */
export async function billingPageFor(m: Member & { stripeCustomerId: string }, back: string): Promise<string> {
  const keys = getSignup();
  if (!keys) throw new Error("billing isn't set up");
  return billingPortal(keys.secretKey, { customer: m.stripeCustomerId, returnUrl: back });
}

/** Where a member who couldn't sign in goes back to: Pilot Light's sign-in. */
export const signInPage = () => {
  const pl = pilotLight();
  return pl ? `${pl.url}/login` : getSiteUrl();
};

/** An ended subscription, renewed: Stripe's payment page for their plan, as their own customer in Stripe. */
export async function startRenewal(token: string, plan: string | null): Promise<string | null> {
  const keys = getSignup();
  const m = await memberForLink(token);
  if (!keys || !m || m.subscriptionStatus !== "canceled") return null;
  const site = getSiteUrl();
  const { url } = await startSubscriptionCheckout(keys.secretKey, {
    priceId: planFor(plan, keys.priceIds),
    customer: m.stripeCustomerId,
    // Stripe's message names the member this renews (lib/subscriptions.ts checks it's their own customer).
    metadata: { member_id: m.id },
    successUrl: `${site}/billing/renewed`,
    cancelUrl: `${site}/billing/open?t=${encodeURIComponent(token)}`,
  });
  return url;
}
