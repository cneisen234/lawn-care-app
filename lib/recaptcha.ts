// Google reCAPTCHA v3 (plan.md Step 14b, gate M5a): the page asks Google for an invisible token, and the server asks
// Google whether it's real. Accepted only when Google says it is, for this action, on this site, with a score of at
// least 0.5 (Google's suggested line between a person and a bot). Off until the keys exist.

import "server-only";
import { getRecaptcha, getSiteUrl } from "@/lib/env";

const PASS_SCORE = 0.5;

type Verdict = { success: boolean; score?: number; action?: string; hostname?: string };

/** True when there's no check yet (no keys), or Google vouches for this token. */
export async function passesRecaptcha(token: string | null, action: string): Promise<boolean> {
  const keys = getRecaptcha();
  if (!keys) return true;
  if (!token) return false;
  try {
    const res = await fetch("https://www.google.com/recaptcha/api/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret: keys.secretKey, response: token }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return false;
    const v = (await res.json()) as Verdict;
    return v.success && v.action === action && (v.score ?? 0) >= PASS_SCORE && v.hostname === new URL(getSiteUrl()).hostname;
  } catch {
    return false;
  }
}
