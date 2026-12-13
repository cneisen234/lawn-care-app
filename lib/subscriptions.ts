// Stripe's messages about the App's own subscriptions (plan.md Step 21, Part 2), on the App's own Stripe account
// (apart from Step 13's messages about members' accounts). The signature is checked against the raw body before
// anything is read.
//
//  - checkout.session.completed: a new member paid on Stripe's payment page (Part 1), so their member row is
//    written from what they typed. Pilot Light sees the new row and makes their sign-in and sends the welcome
//    email (Step 7), as for a member added by hand. A renewal from the Billing page (Part 3) instead gives the
//    member it names the new subscription, so their account comes back.
//    (Pilot Light is nudged after every change, so that happens right away rather than at its daily sweep.)
//  - customer.subscription.created / updated / deleted: a renewal, a failed payment (past due: Step 7's 30 days
//    and banner), a plan change, a cancellation. Their row is brought to the subscription's state.
//
// Stripe may send a message twice, or out of order, so the subscription's state is always read from Stripe itself,
// never taken from the message: a repeat changes nothing and an older message can't undo a newer one.

import "server-only";
import { and, eq, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { members } from "@/lib/db/schema";
import { getSignup, type SignupKeys } from "@/lib/env";
import { notifyChange } from "@/lib/pilot-light/notify";
import { getSubscription, stripeEvent, type StripeEvent, type SubscriptionNow } from "@/lib/pilot-light/stripe";
import { timezoneOf } from "@/lib/signup";

type Status = (typeof members.$inferSelect)["subscriptionStatus"];

/** Stripe's subscription states as the App's access reads them (Step 7); null leaves the member as they are. */
export function statusOf(stripeStatus: string): Status | null {
  switch (stripeStatus) {
    case "trialing":
      return "trialing";
    case "active":
      return "active";
    // Unpaid: Stripe gave up retrying. Still past due, so Pilot Light's 30 days keep counting from the first miss.
    case "past_due":
    case "unpaid":
      return "past_due";
    // Paused: a free trial ended with no card. No access until they add one (then Stripe says active).
    case "canceled":
    case "incomplete_expired":
    case "paused":
      return "canceled";
    default:
      return null; // incomplete: the first payment hasn't gone through yet
  }
}

export async function receiveSubscriptionMessage(body: string, signature: string | null): Promise<{ status: number; message: string }> {
  const keys = getSignup();
  if (!keys) return { status: 404, message: "not found" };
  const event = stripeEvent(signature, body, keys.webhookSecret);
  if (!event) return { status: 400, message: "not signed by Stripe" };
  if (event.account) return { status: 200, message: "about a member's account, not the App's" };
  let changed: string[] = [];
  if (event.type === "checkout.session.completed") changed = await checkoutCompleted(keys, event);
  else if (event.type.startsWith("customer.subscription.") && ["created", "updated", "deleted"].includes(event.type.slice(22))) {
    changed = await bringUpToDate(await getSubscription(keys.secretKey, String(event.data.object.id)));
  }
  // The row's change is already recorded for Pilot Light; this tells it to look now. A failed nudge is picked up
  // by its daily sweep, so it never fails the message.
  for (const id of changed) await notifyChange({ type: "member.subscription", ref: { table: "members", id }, key: `stripe:${event.id}:${id}` }).catch(() => {});
  return { status: 200, message: "received" };
}

const idOf = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" && "id" in v ? String((v as { id: unknown }).id) : null);

type Session = { mode?: string; subscription?: unknown; customer_email?: string | null; customer_details?: { email?: string | null } | null; metadata?: Record<string, string> | null };

/** A new member paid: their row, from what they typed on the sign-up form (it rode along with the payment). The ids changed. */
async function checkoutCompleted(keys: SignupKeys, e: StripeEvent): Promise<string[]> {
  const s = e.data.object as Session;
  const subscriptionId = idOf(s.subscription);
  if (s.mode !== "subscription" || !subscriptionId) return []; // not a sign-up
  const sub = await getSubscription(keys.secretKey, subscriptionId);
  const status = statusOf(sub.status);
  const email = (s.customer_email ?? s.customer_details?.email ?? "").trim().toLowerCase();
  const md = s.metadata ?? {};
  const businessName = (md.business_name ?? "").trim().slice(0, 120);
  if (!status || (!md.member_id && (!email || !businessName))) {
    console.error(`[subscriptions] A finished payment (${subscriptionId}) is missing its ${!status ? `state (Stripe says ${sub.status})` : !email ? "email" : "business name"}; no member was added.`);
    return [];
  }
  // A renewal (lib/billing.ts): the member it names gets the new subscription, if this is their own customer in Stripe.
  if (md.member_id) {
    const [m] = await db.select({ id: members.id, customer: members.stripeCustomerId }).from(members).where(eq(members.id, md.member_id)).limit(1);
    if (!m || m.customer !== sub.customer) {
      console.error(`[subscriptions] A renewal (${sub.id}) names a member it doesn't belong to; nothing changed.`);
      return [];
    }
    const renewed = await db
      .update(members)
      .set({ stripeSubscriptionId: sub.id, subscriptionStatus: status, stripePriceId: sub.priceId, currentPeriodEnd: sub.currentPeriodEnd, updatedAt: new Date() })
      .where(and(eq(members.id, m.id), sql`${members.stripeSubscriptionId} is distinct from ${sub.id}`))
      .returning({ id: members.id });
    return renewed.length ? [m.id] : bringUpToDate(sub);
  }
  const added = await db
    .insert(members)
    .values({
      businessName,
      contactName: md.contact_name?.trim().slice(0, 120) || null,
      email,
      phone: md.phone?.trim().slice(0, 40) || null,
      timezone: timezoneOf(md.timezone ?? ""),
      subscriptionStatus: status,
      stripeCustomerId: sub.customer,
      stripeSubscriptionId: sub.id,
      stripePriceId: sub.priceId,
      currentPeriodEnd: sub.currentPeriodEnd,
    })
    .onConflictDoNothing({ target: members.email })
    .returning({ id: members.id });
  if (added.length) return [added[0].id];
  // Already a member with this email: the same payment told twice (bring it up to date), or a second subscription.
  const [m] = await db.select({ sub: members.stripeSubscriptionId }).from(members).where(eq(members.email, email)).limit(1);
  if (m?.sub === sub.id) return bringUpToDate(sub);
  console.error(`[subscriptions] ${email} paid for a subscription (${sub.id}) but is already a member with ${m?.sub ?? "none"}; nothing changed.`);
  return [];
}

/** The member on this subscription, brought to its state; only when something changed, so Pilot Light hears no repeats. */
async function bringUpToDate(sub: SubscriptionNow): Promise<string[]> {
  const status = statusOf(sub.status);
  if (!status) return [];
  const rows = await db
    .update(members)
    .set({ subscriptionStatus: status, stripePriceId: sub.priceId, currentPeriodEnd: sub.currentPeriodEnd, updatedAt: new Date() })
    .where(
      and(
        eq(members.stripeSubscriptionId, sub.id),
        or(
          sql`${members.subscriptionStatus} is distinct from ${status}::subscription_status`,
          sql`${members.stripePriceId} is distinct from ${sub.priceId}`,
          sql`${members.currentPeriodEnd} is distinct from ${sub.currentPeriodEnd}`,
        ),
      ),
    )
    .returning({ id: members.id });
  return rows.map((r) => r.id);
}
