"use client";

// Their saved card (plan.md Step 13b): Remove, asked first (autopay goes with it), and the autopay switch, which does
// what it says the moment it's pressed. Each shows it's working and says what went wrong under it.

import { useState, useTransition } from "react";
import { Switch } from "@/components/Switch";
import { removeSavedCard, turnAutopay } from "../actions";

export function SavedCardControls({ token, label, autopay, businessName }: { token: string; label: string; autopay: boolean; businessName: string }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [on, setOn] = useState(autopay);
  const [busy, start] = useTransition();
  const run = (fn: () => Promise<{ error?: string }>, undo?: () => void) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (r.error) {
        setError(r.error);
        undo?.();
      }
    });
  return (
    <div className="mt-3 space-y-4">
      <div>
        <Switch
          label="Autopay"
          on={on}
          disabled={busy}
          onChange={(next) => {
            setOn(next);
            run(() => turnAutopay(token, next), () => setOn(!next));
          }}
        />
        <p className="mt-2 text-sm text-[var(--ash)]">
          {on
            ? `Each new invoice from ${businessName} is paid with ${label} on its due date. Every invoice email says when, and you can skip any one.`
            : `Pay each new invoice from ${businessName} with ${label} on its due date. You'll still get every invoice first.`}
        </p>
      </div>
      {asking ? (
        <div className="rounded-xl bg-[var(--bone)] p-4">
          <p className="text-[var(--charcoal)]">
            Remove {label}?{on ? " Autopay turns off too." : ""}
          </p>
          <div className="mt-3 flex gap-3">
            <button type="button" disabled={busy} onClick={() => run(() => removeSavedCard(token))} className="btn-primary flex-1 disabled:opacity-70">
              {busy ? "Removing…" : "Remove"}
            </button>
            <button type="button" disabled={busy} onClick={() => setAsking(false)} className="btn-outline flex-1">
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={busy} onClick={() => setAsking(true)} className="text-sm font-semibold text-[var(--forest)] underline disabled:opacity-70">
          Remove this card
        </button>
      )}
      {error ? (
        <p role="alert" className="text-sm text-[var(--charcoal)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
