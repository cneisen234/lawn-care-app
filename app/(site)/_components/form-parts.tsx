"use client";

// The parts the site's own forms share (Sign up, Billing, Renew): the field styles, the plan choice, and Google's
// reCAPTCHA v3 (gate M5a: an invisible token asked for as the form sends, and the line Google's terms allow in
// place of its floating badge).

import Script from "next/script";
import { useState } from "react";
import type { PlanChoice } from "@/lib/signup";

export const fieldInput = "mt-1 w-full rounded-xl border-2 border-[var(--border)] bg-white px-4 py-3 text-base text-[var(--charcoal)] focus:border-[var(--forest)] focus:outline-none";
export const fieldLabel = "block text-sm text-[var(--ash)]";
export const fieldError = "mt-1 text-sm text-[var(--charcoal)]";

type Grecaptcha = { ready: (cb: () => void) => void; execute: (key: string, o: { action: string }) => Promise<string> };

/** Google's token for this action, or null without one (the server then refuses, once the keys exist). */
export function recaptchaToken(siteKey: string, action: string): Promise<string | null> {
  const g = (window as unknown as { grecaptcha?: Grecaptcha }).grecaptcha;
  if (!g) return Promise.resolve(null);
  return new Promise((resolve) => g.ready(() => g.execute(siteKey, { action }).then(resolve, () => resolve(null))));
}

export function RecaptchaScript({ siteKey }: { siteKey: string | null }) {
  return siteKey ? <Script src={`https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(siteKey)}`} strategy="afterInteractive" /> : null;
}

export function RecaptchaNotice({ siteKey }: { siteKey: string | null }) {
  return siteKey ? (
    <p className="text-xs text-[var(--stone)]">
      Protected by reCAPTCHA. Google&rsquo;s{" "}
      <a href="https://policies.google.com/privacy" className="underline">
        Privacy Policy
      </a>{" "}
      and{" "}
      <a href="https://policies.google.com/terms" className="underline">
        Terms
      </a>{" "}
      apply.
    </p>
  ) : null;
}

/**
 * The plan: a choice when there's more than one (names and prices from Stripe), else the one plan, unseen. A form
 * that comes back with an error is reset to its fields' starting values; the plan they switched to must not quietly
 * snap back to the one the page started on, so their pick becomes the starting value.
 */
export function PlanField({ plan, choices }: { plan: string; choices: PlanChoice[] | null }) {
  const [picked, setPicked] = useState(plan);
  if (!choices) return <input type="hidden" name="plan" value={plan} />;
  return (
    <fieldset>
      <legend className={fieldLabel}>Plan</legend>
      <div className="mt-1 space-y-2">
        {choices.map((c) => (
          <label key={c.id} className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border-2 border-[var(--border)] bg-white px-4 py-3 has-[:checked]:border-[var(--forest)]">
            <span className="flex items-center gap-3">
              <input type="radio" name="plan" value={c.id} defaultChecked={c.id === picked} onChange={() => setPicked(c.id)} className="size-4 cursor-pointer accent-[var(--forest)]" />
              <span className="font-semibold text-[var(--charcoal)]">{c.name}</span>
            </span>
            <span className="text-right text-[var(--ash)]">{c.price}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
