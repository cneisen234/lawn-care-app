"use client";

// The sign-up form: business name, your name, email, phone, and the plan when there's more than one (names and
// prices from Stripe). Their time zone comes from their browser. With reCAPTCHA v3's keys (gate M5a) it asks Google
// for an invisible token as it sends.

import { useActionState } from "react";
import type { PlanChoice } from "@/lib/signup";
import { fieldError as error, fieldInput as input, fieldLabel as label, PlanField, RecaptchaNotice, RecaptchaScript, recaptchaToken } from "../_components/form-parts";
import { submitSignup, type SignupState } from "./actions";

export function SignupForm({ plan, choices, siteKey }: { plan: string; choices: PlanChoice[] | null; siteKey: string | null }) {
  const [state, send, sending] = useActionState<SignupState, FormData>(async (prev, fd) => {
    fd.set("timezone", Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
    if (siteKey) fd.set("token", (await recaptchaToken(siteKey, "signup")) ?? "");
    return submitSignup(prev, fd);
  }, {});
  const err = state.fieldErrors ?? {};
  const v = state.values ?? {};

  return (
    <form action={send} className="space-y-4" noValidate>
      <PlanField plan={plan} choices={choices} />
      <RecaptchaScript siteKey={siteKey} />
      <div>
        <label htmlFor="businessName" className={label}>
          Business name
        </label>
        <input id="businessName" name="businessName" defaultValue={v.businessName} autoComplete="organization" maxLength={120} required aria-invalid={Boolean(err.businessName)} className={input} />
        {err.businessName ? <p className={error}>{err.businessName}</p> : null}
      </div>
      <div>
        <label htmlFor="name" className={label}>
          Your name
        </label>
        <input id="name" name="name" defaultValue={v.name} autoComplete="name" maxLength={120} required aria-invalid={Boolean(err.name)} className={input} />
        {err.name ? <p className={error}>{err.name}</p> : null}
      </div>
      <div>
        <label htmlFor="email" className={label}>
          Email
        </label>
        <input id="email" name="email" defaultValue={v.email} type="email" autoComplete="email" inputMode="email" maxLength={200} required aria-invalid={Boolean(err.email)} className={input} />
        {err.email ? (
          <p className={error}>
            {err.email}
            {state.link ? (
              <>
                {" "}
                <a href={state.link.href} className="font-semibold text-[var(--forest)] underline">
                  {state.link.label}
                </a>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
      <div>
        <label htmlFor="phone" className={label}>
          Phone (optional)
        </label>
        <input id="phone" name="phone" defaultValue={v.phone} type="tel" autoComplete="tel" inputMode="tel" maxLength={40} className={input} />
      </div>
      <button type="submit" disabled={sending} className="btn-primary w-full disabled:opacity-70">
        {sending ? "Opening payment…" : "Continue to payment"}
      </button>
      {state.error ? (
        <p role="alert" className="text-sm text-[var(--charcoal)]">
          {state.error}
        </p>
      ) : null}
      <RecaptchaNotice siteKey={siteKey} />
    </form>
  );
}
