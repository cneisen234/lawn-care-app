"use server";

// The sign-up form (plan.md Step 21, Part 1): checked here, then lib/signup.ts. Going through ends on Stripe's own
// payment page; anything that stops it is said beside the field it's about, or under the button.

import { redirect } from "next/navigation";
import { pilotLight } from "@/lib/pilot-light/config";
import { startSignup } from "@/lib/signup";

type Field = "businessName" | "name" | "email";
/** `values`: what they typed, kept in the form when it doesn't go through. `link`: where to go instead (sign in, or renew). */
export type SignupState = { error?: string; fieldErrors?: Partial<Record<Field, string>>; values?: Record<string, string>; link?: { href: string; label: string } };

const clean = (v: FormDataEntryValue | null, max: number) => String(v ?? "").trim().slice(0, max);

export async function submitSignup(_: SignupState, fd: FormData): Promise<SignupState> {
  const businessName = clean(fd.get("businessName"), 120).replace(/\s+/g, " ");
  const name = clean(fd.get("name"), 120).replace(/\s+/g, " ");
  const email = clean(fd.get("email"), 200);
  const phone = clean(fd.get("phone"), 40) || null;
  const plan = clean(fd.get("plan"), 100) || null;
  const values = { businessName, name, email, phone: phone ?? "" };
  const fieldErrors: SignupState["fieldErrors"] = {};
  if (!/\p{L}|\d/u.test(businessName)) fieldErrors.businessName = "Enter your business's name.";
  if (!/\p{L}/u.test(name)) fieldErrors.name = "Enter your name.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fieldErrors.email = "Enter a valid email.";
  if (Object.keys(fieldErrors).length) return { fieldErrors, values };

  const token = typeof fd.get("token") === "string" ? String(fd.get("token")) : null;
  const r = await startSignup({ businessName, name, email, phone, timezone: clean(fd.get("timezone"), 64), plan, token });
  if ("url" in r) redirect(r.url);
  switch (r.refused) {
    case "member":
      return { fieldErrors: { email: "That email already has an account." }, values, link: pilotLight() ? { href: `${pilotLight()!.url}/login`, label: "Sign in" } : undefined };
    case "ended":
      return { fieldErrors: { email: "Your subscription with this email has ended." }, values, link: { href: "/billing", label: "Renew" } };
    case "in_use":
      return { fieldErrors: { email: "That email is already used for another business's sign-in. Use a different email." }, values };
    case "full":
      return { error: "Sign-ups are full right now. Please check back soon.", values };
    case "closed":
      return { error: "Sign-ups aren't open right now.", values };
    default:
      return { error: "That didn't go through. Please try again in a moment.", values };
  }
}
