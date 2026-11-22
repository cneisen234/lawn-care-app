"use server";

// A visitor's quote request, from an operator's request page (plan.md Step 14b): checked here, then lib/requests.ts.

import { sendRequest } from "@/lib/requests";

type Field = "name" | "email" | "address";
/** `values`: what they typed, kept in the form when it doesn't go through. */
export type RequestState = { sent?: boolean; error?: string; fieldErrors?: Partial<Record<Field, string>>; values?: Record<string, string> };

const clean = (v: FormDataEntryValue | null, max: number) => String(v ?? "").trim().slice(0, max);

export async function submitRequest(slug: string, business: string, _: RequestState, fd: FormData): Promise<RequestState> {
  const name = clean(fd.get("name"), 120).replace(/\s+/g, " ");
  const email = clean(fd.get("email"), 200);
  const phone = clean(fd.get("phone"), 40) || null;
  const address = clean(fd.get("address"), 300).replace(/\s+/g, " ");
  const note = clean(fd.get("note"), 2000) || null;
  const values = { name, email, phone: phone ?? "", address, note: note ?? "" };
  const fieldErrors: RequestState["fieldErrors"] = {};
  if (!/\p{L}/u.test(name)) fieldErrors.name = "Enter your name.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fieldErrors.email = "Enter a valid email.";
  if (address.length < 5) fieldErrors.address = "Enter the address for the work.";
  if (Object.keys(fieldErrors).length) return { fieldErrors, values };
  const token = typeof fd.get("token") === "string" ? String(fd.get("token")) : null;
  const r = await sendRequest(slug, { name, email, phone, address, note, token });
  if (r === "sent") return { sent: true };
  if (r === "gone") return { error: "This page isn't available.", values };
  if (r === "email_limit") return { error: `You've already sent a few requests today. ${business} will be in touch.`, values };
  if (r === "busy") return { error: "Too many requests right now. Please try again later.", values };
  return { error: "That didn't go through. Please try again.", values };
}
