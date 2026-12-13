// Stripe's messages about the App's own subscriptions (plan.md Step 21, Part 2): the webhook endpoint for "Your
// account" (checkout.session.completed, customer.subscription.created / updated / deleted). Public: the signature
// is the gate (lib/subscriptions.ts). "Not found" until the subscription settings exist (gate M10). A failure
// answers 500 so Stripe sends it again; a repeat changes nothing.

import { receiveSubscriptionMessage } from "@/lib/subscriptions";

export async function POST(request: Request) {
  const body = await request.text();
  try {
    const r = await receiveSubscriptionMessage(body, request.headers.get("stripe-signature"));
    return Response.json({ received: r.status === 200, message: r.message }, { status: r.status, headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.error("[stripe subscriptions] couldn't record it:", err);
    return Response.json({ received: false }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
