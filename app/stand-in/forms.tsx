"use client";

// The stand-in's buttons: each shows it's working while it works (no double press), and says what went wrong under it.

import { useActionState, useState } from "react";
import { Switch } from "@/components/Switch";
import { finishGetPaid, payInvoice, type StandInState } from "./actions";

const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

export function FinishSetup({ token }: { token: string }) {
  const [state, act, pending] = useActionState<StandInState>(() => finishGetPaid(token), {});
  return (
    <form action={act} className="mt-6">
      <button type="submit" disabled={pending} className="btn-primary w-full disabled:opacity-70">
        {pending ? "Finishing…" : "Finish setup"}
      </button>
      {state.error ? (
        <p role="alert" className="mt-3 text-sm text-[var(--charcoal)]">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}

/** `businessName`, `replaces`: for the "Save this card" switch's words (plan.md Step 13b): off unless they turn it on. */
export function PayForm({ token, businessName, replaces }: { token: string; businessName: string; replaces: string | null }) {
  const [state, act, pending] = useActionState(payInvoice.bind(null, token), {});
  const [save, setSave] = useState(false);
  if (state.paidCents)
    return (
      <p role="status" className="mt-6 rounded-xl bg-[var(--forest-soft)] px-4 py-3 font-semibold text-[var(--forest-deep)]">
        Paid {money(state.paidCents)}. Thank you!
      </p>
    );
  return (
    <form action={act} className="mt-6">
      <label htmlFor="card" className="block text-sm text-[var(--ash)]">
        Card number
      </label>
      <input
        id="card"
        name="card"
        inputMode="numeric"
        autoComplete="cc-number"
        required
        className="mt-1 w-full rounded-xl border-2 border-[var(--border)] bg-white px-4 py-3 text-base tracking-wider text-[var(--charcoal)] focus:border-[var(--forest)] focus:outline-none"
      />
      <div className="mt-4">
        <Switch name="save" label="Save this card for future invoices" on={save} onChange={setSave} disabled={pending} />
        {save ? (
          <p className="mt-2 text-sm text-[var(--ash)]">
            {businessName} can then charge it for your invoices. {replaces ? `It replaces ${replaces}. ` : ""}You can remove it anytime.
          </p>
        ) : null}
      </div>
      <button type="submit" disabled={pending} className="btn-primary mt-4 w-full disabled:opacity-70">
        {pending ? "Paying…" : "Pay"}
      </button>
      {state.error ? (
        <p role="alert" className="mt-3 text-sm text-[var(--charcoal)]">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
