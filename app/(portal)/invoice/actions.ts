"use server";

// Paying an invoice from its page (plan.md Step 14): the link checked again, then the payment for what's still owed
// (never an amount from the browser). Before the App's Stripe keys are in, the stand-in's card form; after, Stripe's
// own card form on this page. Saved cards (Step 13b): one tap with the card they saved, and skipping one autopay.

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { portalInvoice } from "@/lib/portal";
import { createCardPayment, PaymentRefused, payWithSavedCard, skipAutopay, startInvoicePayment } from "@/lib/payments";

export type PayState = { error?: string; stripe?: { publishableKey: string; account: string; amountCents: number } };

const CANT = "This invoice can't be paid online. Reply to the email to arrange payment.";

export async function startPay(token: string): Promise<PayState> {
  const inv = await portalInvoice(token);
  if (!inv?.canPay) return { error: CANT };
  let start: Awaited<ReturnType<typeof startInvoicePayment>>;
  try {
    start = await startInvoicePayment(inv.id);
  } catch (err) {
    if (err instanceof PaymentRefused) return { error: err.message };
    throw err;
  }
  if (start.kind === "stand-in") redirect(`/pay/${start.token}`);
  return { stripe: { publishableKey: start.publishableKey, account: start.account, amountCents: start.amountCents } };
}

/** Stripe's card form pressed: the payment made now, the card kept when they turned on "Save this card". */
export async function createPayment(token: string, save: boolean): Promise<{ clientSecret?: string; error?: string }> {
  const inv = await portalInvoice(token);
  if (!inv?.canPay) return { error: CANT };
  try {
    return { clientSecret: (await createCardPayment(inv.id, save === true)).clientSecret };
  } catch (err) {
    if (err instanceof PaymentRefused) return { error: err.message };
    throw err;
  }
}

export type SavedPayState = { error?: string; paidCents?: number; confirm?: { publishableKey: string; account: string; clientSecret: string; amountCents: number } };

/** "Pay with Visa ending 4242": what's owed, charged to their saved card (their bank may ask them to confirm). */
export async function payWithSaved(token: string): Promise<SavedPayState> {
  const inv = await portalInvoice(token);
  if (!inv?.canPay || !inv.savedCard) return { error: CANT };
  try {
    const r = await payWithSavedCard(inv.id);
    if (r.kind === "confirm") return { confirm: { publishableKey: r.publishableKey, account: r.account, clientSecret: r.clientSecret, amountCents: r.amountCents } };
    refresh();
    return { paidCents: r.amountCents };
  } catch (err) {
    if (err instanceof PaymentRefused) return { error: err.message };
    throw err;
  }
}

/** "Don't autopay this invoice": its charge cancelled; they pay it themselves. */
export async function skipThisAutopay(token: string): Promise<{ error?: string }> {
  const inv = await portalInvoice(token);
  if (!inv) return { error: "This invoice couldn't be found." };
  if (inv.autopayOn) await skipAutopay(inv.id);
  refresh();
  return {};
}
