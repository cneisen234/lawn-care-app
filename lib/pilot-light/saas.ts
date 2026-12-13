// A SaaS product's site, before it takes a new member's card (lawn-care-app/plan.md Step 21): asks Pilot Light
// whether the email can become a member's sign-in here and whether there's room under the member limit, so nobody
// pays for a sign-in they can't have. Signed with the site's secret, like every request to Pilot Light.
//
//  - email "free": go ahead. "member": already a member here, so they sign in. "in_use": another business's
//    sign-in (or someone else's here): one email is one sign-in, so they use another.
//  - room false: the product is full for now; take no card.

import { pilotLight, siteSecret } from "./config";
import { signRequest } from "./signature";

export type SignupCheck = { email: "free" | "member" | "in_use"; room: boolean };

/** Pilot Light's answer, or null when it can't be asked right now (take no card; try again later). */
export async function signupCheck(email: string): Promise<SignupCheck | null> {
  const target = pilotLight();
  if (!target) return null;
  const path = `/api/sites/${encodeURIComponent(target.businessId)}/signup-check`;
  const body = JSON.stringify({ email });
  try {
    const res = await fetch(target.url + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...signRequest(siteSecret(), "POST", path, body) },
      body,
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      console.error(`[pilot-light] Pilot Light answered ${res.status} to a sign-up check.`);
      return null;
    }
    const r = (await res.json()) as Partial<SignupCheck>;
    return (r.email === "free" || r.email === "member" || r.email === "in_use") && typeof r.room === "boolean" ? { email: r.email, room: r.room } : null;
  } catch (err) {
    console.error(`[pilot-light] Couldn't reach Pilot Light for a sign-up check (${(err as Error).message}).`);
    return null;
  }
}
