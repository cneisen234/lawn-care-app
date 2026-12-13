// After Stripe's payment page (plan.md Step 21, Part 1): their payment went through, and Stripe's message makes
// their member row; Pilot Light then emails them the link to set their password. Until the subscription settings
// exist (gate M10) this page doesn't exist either.

import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PlainPage } from "../../_components/plain-page";
import { getSignup } from "@/lib/env";

/** Titled only once the page exists, so nothing mentions signing up before then. */
export function generateMetadata() {
  return getSignup() ? { title: "Check your email" } : {};
}

/** The whole page, only once the subscription settings exist: before then, nothing of it is sent. */
async function Done() {
  await connection();
  if (!getSignup()) notFound();
  return <PlainPage title="Check your email" intro="Your payment went through. We’re sending a link to set your password and sign in." />;
}

export default function Page() {
  return (
    <Suspense fallback={<div className="min-h-[60vh]" />}>
      <Done />
    </Suspense>
  );
}
