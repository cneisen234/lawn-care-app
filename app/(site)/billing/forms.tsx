"use client";

// The Billing pages' forms: their email, for a link; and their plan, to renew.

import { useActionState } from "react";
import type { PlanChoice } from "@/lib/signup";
import { fieldError, fieldInput, fieldLabel, PlanField, RecaptchaNotice, RecaptchaScript, recaptchaToken } from "../_components/form-parts";
import { renew, requestLink, type LinkState, type RenewState } from "./actions";

export function LinkForm({ siteKey, minutes }: { siteKey: string | null; minutes: number }) {
  const [state, send, sending] = useActionState<LinkState, FormData>(async (prev, fd) => {
    if (siteKey) fd.set("token", (await recaptchaToken(siteKey, "billing")) ?? "");
    return requestLink(prev, fd);
  }, {});
  if (state.sent) {
    return (
      <div role="status">
        <h2 className="font-[family-name:var(--font-zilla)] text-2xl font-bold leading-tight text-[var(--charcoal)]">Check your email</h2>
        <p className="mt-2 text-[var(--ash)]">
          If {state.email} has an account, we&rsquo;ve sent it a link. It works for {minutes} minutes.
        </p>
      </div>
    );
  }
  return (
    <form action={send} className="space-y-4" noValidate>
      <RecaptchaScript siteKey={siteKey} />
      <div>
        <label htmlFor="email" className={fieldLabel}>
          Your sign-in email
        </label>
        <input id="email" name="email" defaultValue={state.email} type="email" autoComplete="email" inputMode="email" maxLength={200} required aria-invalid={Boolean(state.error)} className={fieldInput} />
        {state.error ? <p className={fieldError}>{state.error}</p> : null}
      </div>
      <button type="submit" disabled={sending} className="btn-primary w-full disabled:opacity-70">
        {sending ? "Sending…" : "Email me a link"}
      </button>
      <RecaptchaNotice siteKey={siteKey} />
    </form>
  );
}

export function RenewForm({ token, plan, choices }: { token: string; plan: string; choices: PlanChoice[] | null }) {
  const [state, send, sending] = useActionState<RenewState, FormData>(renew, {});
  return (
    <form action={send} className="space-y-4">
      <input type="hidden" name="t" value={token} />
      <PlanField plan={plan} choices={choices} />
      <button type="submit" disabled={sending} className="btn-primary w-full disabled:opacity-70">
        {sending ? "Opening payment…" : "Continue to payment"}
      </button>
      {state.error ? (
        <p role="alert" className="text-sm text-[var(--charcoal)]">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
