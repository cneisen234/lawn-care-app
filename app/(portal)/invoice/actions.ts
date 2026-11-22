"use server";

// Paying an invoice from its page (plan.md Step 14): the link checked again, then the payment started for what's still
// owed (never an amount from the browser). Before the App's Stripe keys are in, the stand-in's card form; after, Stripe's
// own card form on this page.

import { redirect } from "next/navigation";
import { portalInvoice } from "@/lib/portal";
import { PaymentRefused, startInvoicePayment } from "@/lib/payments";

export type PayState = { error?: string; stripe?: { publishableKey: string; account: string; clientSecret: string; amountCents: number } };

export async function startPay(token: string): Promise<PayState> {
  const inv = await portalInvoice(token);
  if (!inv?.canPay) return { error: "This invoice can't be paid online. Reply to the email to arrange payment." };
  let start: Awaited<ReturnType<typeof startInvoicePayment>>;
  try {
    start = await startInvoicePayment(inv.id);
  } catch (err) {
    if (err instanceof PaymentRefused) return { error: err.message };
    throw err;
  }
  if (start.kind === "stand-in") redirect(`/pay/${start.token}`);
  return { stripe: { publishableKey: start.publishableKey, account: start.account, clientSecret: start.clientSecret, amountCents: start.amountCents } };
}
