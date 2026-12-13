"use client";

// The site's on/off switch (in place of a checkbox): the switch and its words are one button, announced as a
// switch, sending `name=on` with its form only while it's on, the same as a ticked checkbox would. Given `on` and
// `onChange`, the page keeps it (a choice that does something the moment it's pressed).

import { useState } from "react";

export function Switch({
  name,
  label,
  defaultOn = false,
  on: given,
  onChange,
  disabled = false,
}: {
  name?: string;
  label: React.ReactNode;
  defaultOn?: boolean;
  on?: boolean;
  onChange?: (on: boolean) => void;
  disabled?: boolean;
}) {
  const [own, setOwn] = useState(defaultOn);
  const on = given ?? own;
  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        disabled={disabled}
        onClick={() => {
          if (given === undefined) setOwn(!on);
          onChange?.(!on);
        }}
        className="flex items-center gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--forest)] disabled:opacity-60"
      >
        <span className={`relative h-7 w-12 shrink-0 rounded-full transition-colors motion-reduce:transition-none ${on ? "bg-[var(--forest)]" : "bg-[var(--stone)]"}`}>
          <span className={`absolute top-1 left-1 h-5 w-5 rounded-full bg-white transition-transform motion-reduce:transition-none ${on ? "translate-x-5" : ""}`} />
        </span>
        <span className="text-[var(--charcoal)]">{label}</span>
      </button>
      {on && name ? <input type="hidden" name={name} value="on" /> : null}
    </>
  );
}
