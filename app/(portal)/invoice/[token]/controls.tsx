"use client";

// The invoice's buttons: Pay (it shows it's working; no double press) and Print. With the App's Stripe keys in, Pay opens
// Stripe's own card form here (Stripe.js from js.stripe.com, as Stripe requires), on the member's own account; Stripe's
// own words for a declined card show under it. Saved cards (plan.md Step 13b): with a card saved, "Pay with Visa ending
// 4242" in one tap, or another card; the card form's "Save this card" switch (off unless they turn it on); and, with
// autopay set for this one, "Don't autopay this invoice".

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Switch } from "@/components/Switch";
import { createPayment, payWithSaved, skipThisAutopay, startPay, type PayState, type SavedPayState } from "../actions";

const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

function Paid({ cents }: { cents: number }) {
  return (
    <p role="status" className="mt-4 rounded-xl bg-[var(--forest-soft)] px-4 py-3 font-semibold text-[var(--forest-deep)]">
      Paid {money(cents)}. Thank you!
    </p>
  );
}

function Problem({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="w-full text-sm text-[var(--charcoal)]">
      {children}
    </p>
  );
}

export function InvoiceButtons({ token, canPay, businessName, savedCard, autopay }: { token: string; canPay: boolean; businessName: string; savedCard: string | null; autopay: boolean }) {
  const [state, act, pending] = useActionState<PayState>(() => startPay(token), {});
  const [saved, paySaved, paying] = useActionState<SavedPayState>(() => payWithSaved(token), {});
  const [skipped, skip, skipping] = useActionState<{ error?: string }>(() => skipThisAutopay(token), {});
  if (state.stripe) return <StripeCardForm {...state.stripe} token={token} businessName={businessName} replaces={savedCard} />;
  if (saved.paidCents) return <Paid cents={saved.paidCents} />;
  if (saved.confirm) return <ConfirmWithBank {...saved.confirm} />;
  const busy = pending || paying || skipping;
  return (
    <div className="mt-4 print:hidden">
      <div className="flex flex-wrap gap-3">
        {canPay && savedCard ? (
          <form action={paySaved} className="w-full">
            <button type="submit" disabled={busy} className="btn-primary w-full disabled:opacity-70">
              {paying ? "Paying…" : `Pay with ${savedCard}`}
            </button>
          </form>
        ) : null}
        {canPay ? (
          <form action={act} className="flex-1">
            <button type="submit" disabled={busy} className={`${savedCard ? "btn-outline" : "btn-primary"} w-full disabled:opacity-70`}>
              {pending ? "Opening…" : savedCard ? "Use another card" : "Pay"}
            </button>
          </form>
        ) : null}
        <button type="button" onClick={() => window.print()} className={`btn-outline ${canPay ? "" : "flex-1"}`}>
          Print
        </button>
        {state.error ? <Problem>{state.error}</Problem> : null}
        {saved.error ? <Problem>{saved.error}</Problem> : null}
      </div>
      {autopay ? (
        <form action={skip} className="mt-3">
          <button type="submit" disabled={busy} className="text-sm font-semibold text-[var(--forest)] underline disabled:opacity-70">
            {skipping ? "Saving…" : "Don't autopay this invoice"}
          </button>
          {skipped.error ? <Problem>{skipped.error}</Problem> : null}
        </form>
      ) : null}
    </div>
  );
}

type StripeElements = { submit: () => Promise<{ error?: { message?: string } }>; update: (o: object) => void; create: (k: string) => { mount: (el: HTMLElement) => void } };
type StripeJs = {
  elements: (o: object) => StripeElements;
  confirmPayment: (o: { elements: StripeElements; clientSecret: string; confirmParams: { return_url: string }; redirect: "if_required" }) => Promise<{ error?: { message?: string }; paymentIntent?: { status: string } }>;
  handleNextAction: (o: { clientSecret: string }) => Promise<{ error?: { message?: string }; paymentIntent?: { status: string } }>;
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

/**
 * Stripe's card form (its "collect the card first" setup): the payment is made when they press Pay, once they've
 * chosen whether to save the card, so saving is never decided for them.
 */
function StripeCardForm({ publishableKey, account, amountCents, token, businessName, replaces }: NonNullable<PayState["stripe"]> & { token: string; businessName: string; replaces: string | null }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const ready = useRef<{ stripe: StripeJs; elements: StripeElements } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState(false);
  const [save, setSave] = useState(false);
  useEffect(() => {
    let gone = false;
    loadStripe()
      .then((Stripe) => {
        if (gone || !box.current) return;
        const stripe = Stripe(publishableKey, { stripeAccount: account });
        const elements = stripe.elements({ mode: "payment", amount: amountCents, currency: "usd" });
        elements.create("payment").mount(box.current);
        ready.current = { stripe, elements };
      })
      .catch(() => setError("The card form didn't load. Check your connection and try again."));
    return () => {
      gone = true;
    };
  }, [publishableKey, account, amountCents]);
  function choose(on: boolean) {
    setSave(on);
    // Stripe's form says so to them too (as its rules for saving a card ask).
    ready.current?.elements.update({ setupFutureUsage: on ? "off_session" : null });
  }
  async function pay() {
    if (!ready.current) return;
    setBusy(true);
    setError(null);
    const { stripe, elements } = ready.current;
    const checked = await elements.submit();
    if (checked.error) {
      setBusy(false);
      return setError(checked.error.message ?? "Check the card details.");
    }
    const made = await createPayment(token, save);
    if (!made.clientSecret) {
      setBusy(false);
      return setError(made.error ?? "The payment didn't go through.");
    }
    const r = await stripe.confirmPayment({ elements, clientSecret: made.clientSecret, confirmParams: { return_url: window.location.href }, redirect: "if_required" });
    setBusy(false);
    if (r.error) return setError(r.error.message ?? "The payment didn't go through.");
    setPaid(true);
    // Stripe's message records it on the site in a moment; then the page shows it paid.
    setTimeout(() => router.refresh(), 3000);
  }
  if (paid) return <Paid cents={amountCents} />;
  return (
    <div className="mt-4 print:hidden">
      <div ref={box} />
      <div className="mt-4">
        <Switch label="Save this card for future invoices" on={save} onChange={choose} disabled={busy} />
        {save ? (
          <p className="mt-2 text-sm text-[var(--ash)]">
            {businessName} can then charge it for your invoices. {replaces ? `It replaces ${replaces}. ` : ""}You can remove it anytime.
          </p>
        ) : null}
      </div>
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

/** Their bank asked them to confirm the saved card's payment: Stripe's own step, then paid. */
function ConfirmWithBank({ publishableKey, account, clientSecret, amountCents }: NonNullable<SavedPayState["confirm"]>) {
  const router = useRouter();
  const [state, setState] = useState<"asking" | "paid" | string>("asking");
  useEffect(() => {
    let gone = false;
    loadStripe()
      .then((Stripe) => Stripe(publishableKey, { stripeAccount: account }).handleNextAction({ clientSecret }))
      .then((r) => {
        if (gone) return;
        if (r.error) return setState(r.error.message ?? "The payment didn't go through.");
        setState("paid");
        setTimeout(() => router.refresh(), 3000);
      })
      .catch(() => !gone && setState("Your bank's check didn't load. Check your connection and try again."));
    return () => {
      gone = true;
    };
  }, [publishableKey, account, clientSecret, router]);
  if (state === "paid") return <Paid cents={amountCents} />;
  if (state === "asking") return <p className="mt-4 text-sm text-[var(--ash)]">Confirming with your bank…</p>;
  return (
    <p role="alert" className="mt-4 text-sm text-[var(--charcoal)]">
      {state}
    </p>
  );
}
