"use server";

// The Billing pages' forms (plan.md Step 21, Part 3): a link by email (lib/billing.ts), and renewing an ended
// subscription from that link.

import { redirect } from "next/navigation";
import { sendBillingLink, startRenewal } from "@/lib/billing";

export type LinkState = { sent?: boolean; error?: string; email?: string };

export async function requestLink(_: LinkState, fd: FormData): Promise<LinkState> {
  const email = String(fd.get("email") ?? "").trim().slice(0, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid email.", email };
  const token = typeof fd.get("token") === "string" ? String(fd.get("token")) : null;
  const r = await sendBillingLink(email, token);
  if (r === "sent") return { sent: true, email };
  return { error: r === "bot" ? "That didn't go through. Please try again in a moment." : "Billing isn't available right now.", email };
}

export type RenewState = { error?: string };

export async function renew(_: RenewState, fd: FormData): Promise<RenewState> {
  let url: string | null = null;
  try {
    url = await startRenewal(String(fd.get("t") ?? ""), String(fd.get("plan") ?? "") || null);
  } catch (err) {
    console.error(`[billing] Stripe didn't open its payment page for a renewal: ${(err as Error).message}`);
    return { error: "That didn't go through. Please try again in a moment." };
  }
  if (!url) return { error: "This link has expired. Go back to Billing for a new one." };
  redirect(url);
}
