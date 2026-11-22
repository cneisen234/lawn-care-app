"use client";

// Approving a quote with an e-signature: the client's full name typed (shown as a signature), "I approve" switched on, then
// Approve. Or Decline, asked once more first. Each button shows it's working; nothing is sent twice.

import { useActionState, useState } from "react";
import { Switch } from "@/components/Switch";
import { approveQuote, declineQuote, type QuoteState } from "../actions";

export function QuoteAnswer({ token, total }: { token: string; total: string }) {
  const [state, approve, approving] = useActionState<QuoteState, FormData>(approveQuote.bind(null, token), {});
  const [declined, decline, declining] = useActionState<QuoteState>(() => declineQuote(token), {});
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState("");
  const err = state.fieldErrors ?? {};
  return (
    <div>
      <form action={approve} className="space-y-4">
        <div>
          <label htmlFor="name" className="block text-sm text-[var(--ash)]">
            Your full name
          </label>
          <input
            id="name"
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            className="mt-1 w-full rounded-xl border-2 border-[var(--border)] bg-white px-4 py-3 font-[family-name:var(--font-caveat)] text-3xl text-[var(--charcoal)] focus:border-[var(--forest)] focus:outline-none"
          />
          {err.name ? <p className="mt-1 text-sm text-[var(--charcoal)]">{err.name}</p> : null}
        </div>
        <Switch name="agree" label={`I approve this quote for ${total}`} />
        {err.agree ? <p className="-mt-2 text-sm text-[var(--charcoal)]">{err.agree}</p> : null}
        <button type="submit" disabled={approving || declining} className="btn-primary w-full disabled:opacity-70">
          {approving ? "Approving…" : "Approve"}
        </button>
      </form>
      <div className="mt-4 border-t border-[var(--border)] pt-4">
        {asking ? (
          <form action={decline} className="flex flex-wrap items-center gap-3">
            <span className="w-full text-sm text-[var(--charcoal)]">Decline this quote?</span>
            <button type="submit" disabled={declining} className="btn-outline disabled:opacity-70">
              {declining ? "Declining…" : "Yes, decline"}
            </button>
            <button type="button" onClick={() => setAsking(false)} className="text-sm font-semibold text-[var(--forest)] underline">
              Keep it
            </button>
          </form>
        ) : (
          <button type="button" onClick={() => setAsking(true)} className="text-sm font-semibold text-[var(--ash)] underline">
            Decline
          </button>
        )}
      </div>
      {state.error || declined.error ? (
        <p role="alert" className="mt-3 text-sm text-[var(--charcoal)]">
          {state.error ?? declined.error}
        </p>
      ) : null}
    </div>
  );
}
