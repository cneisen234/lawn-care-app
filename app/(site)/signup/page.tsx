// Sign up (plan.md Step 21, Part 1): a new operator's details, then Stripe's own payment page for their plan. With
// more than one plan, a choice, its names and prices read from Stripe; the one picked to start with comes from the
// Pricing page's link (/signup?plan=<price id>), else the first. Until the subscription
// settings exist (gate M10) this page doesn't exist, and nothing links to it.

import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getRecaptcha, getSignup } from "@/lib/env";
import { planChoices, planFor } from "@/lib/signup";
import { site } from "@/lib/site";
import { PlainPage } from "../_components/plain-page";
import { SignupForm } from "./form";

/** Titled only once the page exists, so nothing mentions signing up before then. */
export function generateMetadata() {
  return getSignup() ? { title: "Sign up", description: `Start using ${site.name}.` } : {};
}

/** The whole page, only once the subscription settings exist: before then, nothing of it is sent. */
async function Signup({ searchParams }: { searchParams: Promise<{ plan?: string | string[] }> }) {
  await connection();
  const keys = getSignup();
  if (!keys) notFound();
  const [{ plan }, choices] = await Promise.all([searchParams, planChoices(keys.secretKey, keys.priceIds)]);
  const chosen = planFor(typeof plan === "string" ? plan : null, choices ? choices.map((c) => c.id) : keys.priceIds);
  return (
    <PlainPage title="Sign up" intro="Pay on the next page. Then check your email to set your password.">
      <SignupForm plan={chosen} choices={choices} siteKey={getRecaptcha()?.siteKey ?? null} />
    </PlainPage>
  );
}

export default function Page({ searchParams }: PageProps<"/signup">) {
  return (
    <Suspense fallback={<div className="min-h-[70vh]" />}>
      <Signup searchParams={searchParams} />
    </Suspense>
  );
}
