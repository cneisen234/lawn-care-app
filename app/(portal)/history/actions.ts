"use server";

// A client's saved card on their history page (plan.md Step 13b): removing it, and autopay on or off. Only from their
// own link (signed by this site); autopay is theirs alone to turn on, never the business's.

import { refresh } from "next/cache";
import { portalClient } from "@/lib/portal";
import { PaymentRefused, removeCard, setAutopay } from "@/lib/payments";

export type CardState = { error?: string };

const GONE = "This page couldn't be found. Open it again from your invoice.";

export async function removeSavedCard(token: string): Promise<CardState> {
  const client = await portalClient(token);
  if (!client) return { error: GONE };
  await removeCard(client.memberId, client.id);
  refresh();
  return {};
}

export async function turnAutopay(token: string, on: boolean): Promise<CardState> {
  const client = await portalClient(token);
  if (!client) return { error: GONE };
  try {
    await setAutopay(client.memberId, client.id, on === true);
  } catch (err) {
    if (err instanceof PaymentRefused) return { error: err.message };
    throw err;
  }
  refresh();
  return {};
}
