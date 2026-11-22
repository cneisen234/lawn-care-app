"use client";

// The request form: name, email, phone, address, what they need. With reCAPTCHA v3's keys (gate M5a) it asks Google
// for an invisible token as it sends; the server checks it (lib/recaptcha.ts). Sent once; the button shows it's working.

import Script from "next/script";
import { useActionState } from "react";
import { submitRequest, type RequestState } from "../actions";

type Grecaptcha = { ready: (cb: () => void) => void; execute: (key: string, o: { action: string }) => Promise<string> };

function recaptchaToken(siteKey: string): Promise<string | null> {
  const g = (window as unknown as { grecaptcha?: Grecaptcha }).grecaptcha;
  if (!g) return Promise.resolve(null);
  return new Promise((resolve) => g.ready(() => g.execute(siteKey, { action: "request" }).then(resolve, () => resolve(null))));
}

const input = "mt-1 w-full rounded-xl border-2 border-[var(--border)] bg-white px-4 py-3 text-base text-[var(--charcoal)] focus:border-[var(--forest)] focus:outline-none";
const label = "block text-sm text-[var(--ash)]";
const error = "mt-1 text-sm text-[var(--charcoal)]";

export function RequestForm({ slug, business, siteKey }: { slug: string; business: string; siteKey: string | null }) {
  const [state, send, sending] = useActionState<RequestState, FormData>(async (prev, fd) => {
    if (siteKey) fd.set("token", (await recaptchaToken(siteKey)) ?? "");
    return submitRequest(slug, business, prev, fd);
  }, {});
  const err = state.fieldErrors ?? {};
  const v = state.values ?? {};

  if (state.sent) {
    return (
      <div>
        <p className="text-lg font-semibold text-[var(--charcoal)]">Request sent</p>
        <p className="mt-1 text-[var(--ash)]">{business} will be in touch.</p>
      </div>
    );
  }

  return (
    <form action={send} className="space-y-4" noValidate>
      {siteKey ? <Script src={`https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(siteKey)}`} strategy="afterInteractive" /> : null}
      <div>
        <label htmlFor="name" className={label}>
          Your name
        </label>
        <input id="name" name="name" defaultValue={v.name} autoComplete="name" required aria-invalid={Boolean(err.name)} className={input} />
        {err.name ? <p className={error}>{err.name}</p> : null}
      </div>
      <div>
        <label htmlFor="email" className={label}>
          Email
        </label>
        <input id="email" name="email" defaultValue={v.email} type="email" autoComplete="email" inputMode="email" required aria-invalid={Boolean(err.email)} className={input} />
        {err.email ? <p className={error}>{err.email}</p> : null}
      </div>
      <div>
        <label htmlFor="phone" className={label}>
          Phone (optional)
        </label>
        <input id="phone" name="phone" defaultValue={v.phone} type="tel" autoComplete="tel" inputMode="tel" className={input} />
      </div>
      <div>
        <label htmlFor="address" className={label}>
          Address for the work
        </label>
        <input id="address" name="address" defaultValue={v.address} autoComplete="street-address" required aria-invalid={Boolean(err.address)} className={input} />
        {err.address ? <p className={error}>{err.address}</p> : null}
      </div>
      <div>
        <label htmlFor="note" className={label}>
          What do you need? (optional)
        </label>
        <textarea id="note" name="note" defaultValue={v.note} rows={4} maxLength={2000} className={input} />
      </div>
      <button type="submit" disabled={sending} className="btn-primary w-full disabled:opacity-70">
        {sending ? "Sending…" : "Send request"}
      </button>
      {state.error ? (
        <p role="alert" className="text-sm text-[var(--charcoal)]">
          {state.error}
        </p>
      ) : null}
      {/* Google's terms allow this line in place of its floating badge. */}
      {siteKey ? (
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
      ) : null}
    </form>
  );
}
