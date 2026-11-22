"use server";

// A client's answer to a quote, from its page (plan.md Step 14): approved with an e-signature (their full name typed,
// and "I approve" ticked), or declined. Once only; the member is told in Pilot Light.

import { refresh } from "next/cache";
import { answerQuote } from "@/lib/portal";

export type QuoteState = { error?: string; fieldErrors?: { name?: string; agree?: string } };

export async function approveQuote(token: string, _: QuoteState, fd: FormData): Promise<QuoteState> {
  const name = String(fd.get("name") ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  const fieldErrors: QuoteState["fieldErrors"] = {};
  if (name.length < 3 || !/\p{L}/u.test(name)) fieldErrors.name = "Type your full name to sign.";
  if (fd.get("agree") !== "on") fieldErrors.agree = "Switch on “I approve” first.";
  if (fieldErrors.name || fieldErrors.agree) return { fieldErrors };
  const r = await answerQuote(token, { approve: true, name });
  if (r === "gone") return { error: "This quote is no longer available. Reply to the email to reach the business." };
  refresh();
  return {};
}

export async function declineQuote(token: string): Promise<QuoteState> {
  const r = await answerQuote(token, { approve: false });
  if (r === "gone") return { error: "This quote is no longer available. Reply to the email to reach the business." };
  refresh();
  return {};
}
