"use client";

// The invoice's buttons: Pay (it shows it's working; no double press) and Print. With the App's Stripe keys in, Pay opens
// Stripe's own card form here (Stripe.js from js.stripe.com, as Stripe requires), on the member's own account; Stripe's
// own words for a declined card show under it.

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { startPay, type PayState } from "../actions";

const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

export function InvoiceButtons({ token, canPay }: { token: string; canPay: boolean }) {
  const [state, act, pending] = useActionState<PayState>(() => startPay(token), {});
  if (state.stripe) return <StripeCardForm {...state.stripe} />;
  return (
    <div className="mt-4 flex flex-wrap gap-3 print:hidden">
      {canPay ? (
        <form action={act} className="flex-1">
          <button type="submit" disabled={pending} className="btn-primary w-full disabled:opacity-70">
            {pending ? "Opening…" : "Pay"}
          </button>
        </form>
      ) : null}
      <button type="button" onClick={() => window.print()} className={`btn-outline ${canPay ? "" : "flex-1"}`}>
        Print
      </button>
      {state.error ? (
        <p role="alert" className="w-full text-sm text-[var(--charcoal)]">
          {state.error}
        </p>
      ) : null}
    </div>
  );
}

type StripeJs = {
  elements: (o: { clientSecret: string; appearance?: object }) => { create: (k: string) => { mount: (el: HTMLElement) => void } };
  confirmPayment: (o: { elements: unknown; confirmParams: { return_url: string }; redirect: "if_required" }) => Promise<{ error?: { message?: string }; paymentIntent?: { status: string } }>;
};
declare global {
  interface Window {
    Stripe?: (key: string, o: { stripeAccount: string }) => StripeJs;
  }
}

function loadStripe(): Promise<NonNullable<Window["Stripe"]>> {
  if (window.Stripe) return Promise.resolve(window.Stripe);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://js.stripe.com/v3/";
    s.onload = () => (window.Stripe ? resolve(window.Stripe) : reject(new Error("Stripe didn't load")));
    s.onerror = () => reject(new Error("Stripe didn't load"));
    document.head.appendChild(s);
  });
}

function StripeCardForm({ publishableKey, account, clientSecret, amountCents }: NonNullable<PayState["stripe"]>) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const ready = useRef<{ stripe: StripeJs; elements: unknown } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState(false);
  useEffect(() => {
    let gone = false;
    loadStripe()
      .then((Stripe) => {
        if (gone || !box.current) return;
        const stripe = Stripe(publishableKey, { stripeAccount: account });
        const elements = stripe.elements({ clientSecret });
        elements.create("payment").mount(box.current);
        ready.current = { stripe, elements };
      })
      .catch(() => setError("The card form didn't load. Check your connection and try again."));
    return () => {
      gone = true;
    };
  }, [publishableKey, account, clientSecret]);
  async function pay() {
    if (!ready.current) return;
    setBusy(true);
    setError(null);
    const r = await ready.current.stripe.confirmPayment({ elements: ready.current.elements, confirmParams: { return_url: window.location.href }, redirect: "if_required" });
    setBusy(false);
    if (r.error) return setError(r.error.message ?? "The payment didn't go through.");
    setPaid(true);
    // Stripe's message records it on the site in a moment; then the page shows it paid.
    setTimeout(() => router.refresh(), 3000);
  }
  if (paid)
    return (
      <p role="status" className="mt-4 rounded-xl bg-[var(--forest-soft)] px-4 py-3 font-semibold text-[var(--forest-deep)]">
        Paid {money(amountCents)}. Thank you!
      </p>
    );
  return (
    <div className="mt-4 print:hidden">
      <div ref={box} />
      <button type="button" onClick={pay} disabled={busy} className="btn-primary mt-4 w-full disabled:opacity-70">
        {busy ? "Paying…" : `Pay ${money(amountCents)}`}
      </button>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-[var(--charcoal)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
