// The emailed billing link (plan.md Step 21, Part 3): Stripe's own billing page for their subscription, or for one
// that's ended, the renew page (their plan, then Stripe's payment page). An expired or changed link says so, with
// the way to a new one. Until the subscription settings exist (gate M10) this page doesn't exist.

import Link from "next/link";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { billingPageFor, LINK_MINUTES, memberForLink, signInPage } from "@/lib/billing";
import { getSignup } from "@/lib/env";
import { planChoices, planFor } from "@/lib/signup";
import { PlainPage } from "../../_components/plain-page";
import { RenewForm } from "../forms";

export function generateMetadata() {
  return getSignup() ? { title: "Billing", robots: { index: false } } : {};
}

async function Open({ searchParams }: { searchParams: Promise<{ t?: string | string[] }> }) {
  await connection();
  const keys = getSignup();
  if (!keys) notFound();
  const { t } = await searchParams;
  const token = typeof t === "string" ? t : "";
  const m = await memberForLink(token);
  if (!m) {
    return (
      <PlainPage title="This link has expired" intro={`Billing links work for ${LINK_MINUTES} minutes.`}>
        <Link href="/billing" className="btn-primary w-full">
          Email me a new link
        </Link>
      </PlainPage>
    );
  }
  if (m.subscriptionStatus === "canceled") {
    const choices = await planChoices(keys.secretKey, keys.priceIds);
    const plan = planFor(m.stripePriceId, choices ? choices.map((c) => c.id) : keys.priceIds);
    return (
      <PlainPage title="Renew" intro="Your subscription has ended. Your account and records are still here. Pay on the next page to pick up where you left off.">
        <RenewForm token={token} plan={plan} choices={choices} />
      </PlainPage>
    );
  }
  let url: string | null = null;
  try {
    url = await billingPageFor(m, signInPage());
  } catch (err) {
    console.error(`[billing] Stripe didn't open its billing page: ${(err as Error).message}`);
  }
  if (url) redirect(url);
  return <PlainPage title="That didn't go through" intro="Please try the link again in a moment." />;
}

export default function Page({ searchParams }: PageProps<"/billing/open">) {
  return (
    <Suspense fallback={<div className="min-h-[70vh]" />}>
      <Open searchParams={searchParams} />
    </Suspense>
  );
}
