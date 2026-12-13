// Billing (plan.md Step 21, Part 3): for a member who can't sign in (their subscription ended, or a payment is more
// than 30 days late), where Pilot Light's sign-in sends them. Their sign-in email gets a link to their billing
// (lib/billing.ts). Members who can sign in use Billing in their Settings. Until the subscription settings exist
// (gate M10) this page doesn't exist, and nothing links to it.

import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { LINK_MINUTES } from "@/lib/billing";
import { getRecaptcha, getSignup } from "@/lib/env";
import { PlainPage } from "../_components/plain-page";
import { LinkForm } from "./forms";

/** Titled only once the page exists, so nothing mentions billing before then. */
export function generateMetadata() {
  return getSignup() ? { title: "Billing", description: "Update your card, see your receipts or renew." } : {};
}

async function Billing() {
  await connection();
  if (!getSignup()) notFound();
  return (
    <PlainPage title="Billing" intro="Update your card, see your receipts or renew. We'll email you a link.">
      <LinkForm siteKey={getRecaptcha()?.siteKey ?? null} minutes={LINK_MINUTES} />
    </PlainPage>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<div className="min-h-[70vh]" />}>
      <Billing />
    </Suspense>
  );
}
