// Signing up for the App (plan.md Step 21, Part 1): a new operator's details, checked, then Stripe's own payment
// page for their plan. Nothing is written here: their member row is written by Stripe's message once they've paid
// (Part 2), and Pilot Light then makes their sign-in and sends the welcome email (Step 7).
//
// Before any card is taken: not a bot (reCAPTCHA v3, once M5a's keys exist), the email isn't already a member's
// here, Pilot Light says it can become a sign-in (not another business's) and there's room under the member limit.
// Off until the subscription settings exist (gate M10, on M4's account): then the page doesn't exist.

import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { members } from "@/lib/db/schema";
import { getSignup, getSiteUrl } from "@/lib/env";
import { signupCheck } from "@/lib/pilot-light/saas";
import { startSubscriptionCheckout, StripeCallError, subscriptionPlans, type SubscriptionPlan } from "@/lib/pilot-light/stripe";
import { passesRecaptcha } from "@/lib/recaptcha";

export type SignupInput = { businessName: string; name: string; email: string; phone: string | null; timezone: string; plan: string | null; token: string | null };
export type SignupResult = { url: string } | { refused: "closed" | "bot" | "member" | "ended" | "in_use" | "full" | "busy" | "stripe" };

const DEFAULT_TIMEZONE = "America/Detroit";

/** The plan they came for (from the Pricing page's link), if it's one of the App's; else the first. */
export function planFor(plan: string | null, priceIds: string[]): string {
  return plan && priceIds.includes(plan) ? plan : priceIds[0];
}

export type PlanChoice = { id: string; name: string; price: string };

const EVERY: Record<SubscriptionPlan["interval"], [string, string]> = { day: ["a day", "days"], week: ["a week", "weeks"], month: ["a month", "months"], year: ["a year", "years"] };

/** "$29 a month", "$290 a year", "$75 every 3 months": Stripe's own amount, in its currency. */
function priceText(p: SubscriptionPlan): string {
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: p.currency.toUpperCase(), minimumFractionDigits: p.amountCents % 100 ? 2 : 0 }).format(p.amountCents / 100);
  const [one, many] = EVERY[p.interval];
  return `${money} ${p.intervalCount === 1 ? one : `every ${p.intervalCount} ${many}`}`;
}

/**
 * The plans to choose from on the sign-up page, read from Stripe: only when there's more than one. Null when
 * there's one, or Stripe can't be read right now (then the plan from their link, or the first, and Stripe's
 * payment page shows its name and price).
 */
export async function planChoices(secretKey: string, priceIds: string[]): Promise<PlanChoice[] | null> {
  if (priceIds.length < 2) return null;
  try {
    const plans = await subscriptionPlans(secretKey, priceIds);
    return plans.length > 1 ? plans.map((p) => ({ id: p.id, name: p.name, price: priceText(p) })) : null;
  } catch (err) {
    console.error(`[signup] Couldn't read the plans from Stripe: ${(err as Error).message}`);
    return null;
  }
}

/** Their browser's time zone, if it's a real one; else the business's own. */
export const timezoneOf = (tz: string) => (Intl.supportedValuesOf("timeZone").includes(tz) ? tz : DEFAULT_TIMEZONE);

export async function startSignup(input: SignupInput): Promise<SignupResult> {
  const keys = getSignup();
  if (!keys) return { refused: "closed" };
  if (!(await passesRecaptcha(input.token, "signup"))) return { refused: "bot" };
  const email = input.email.trim().toLowerCase();
  const [already] = await db.select({ status: members.subscriptionStatus, customer: members.stripeCustomerId, comped: members.comped }).from(members).where(sql`lower(${members.email}) = ${email}`).limit(1);
  // Their subscription ended: they renew it on the Billing page (their account and records are still there).
  if (already) return { refused: already.status === "canceled" && already.customer && !already.comped ? "ended" : "member" };
  const check = await signupCheck(email);
  if (!check) return { refused: "busy" };
  if (check.email !== "free") return { refused: check.email };
  if (!check.room) return { refused: "full" };

  const plan = planFor(input.plan, keys.priceIds);
  const site = getSiteUrl();
  try {
    const { url } = await startSubscriptionCheckout(keys.secretKey, {
      priceId: plan,
      email,
      // Stripe keeps each value to 500 characters; the form already keeps them shorter.
      metadata: { business_name: input.businessName, contact_name: input.name, phone: input.phone ?? "", timezone: timezoneOf(input.timezone) },
      successUrl: `${site}/signup/done`,
      cancelUrl: `${site}/signup${plan === keys.priceIds[0] ? "" : `?plan=${encodeURIComponent(plan)}`}`,
    });
    return { url };
  } catch (err) {
    console.error(`[signup] Stripe didn't open its payment page: ${err instanceof StripeCallError ? err.message : (err as Error).message}`);
    return { refused: "stripe" };
  }
}
