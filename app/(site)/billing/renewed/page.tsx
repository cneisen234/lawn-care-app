// After renewing (plan.md Step 21, Part 3): their payment went through on Stripe's page; Stripe's message gives
// their account back (lib/subscriptions.ts), so they can sign in again. Until the subscription settings exist
// (gate M10) this page doesn't exist.

import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { signInPage } from "@/lib/billing";
import { getSignup } from "@/lib/env";
import { PlainPage } from "../../_components/plain-page";

export function generateMetadata() {
  return getSignup() ? { title: "Welcome back", robots: { index: false } } : {};
}

async function Renewed() {
  await connection();
  if (!getSignup()) notFound();
  return (
    <PlainPage title="Welcome back" intro="Your payment went through. Sign in to pick up where you left off.">
      <a href={signInPage()} className="btn-primary w-full">
        Sign in
      </a>
    </PlainPage>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<div className="min-h-[60vh]" />}>
      <Renewed />
    </Suspense>
  );
}
