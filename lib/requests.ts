// An operator's request page (plan.md Step 14b): the link they share on their own website, social and flyers.
// What a visitor sends becomes a new quote request for that operator only, waiting on their Today in Pilot Light.
// Bots: reCAPTCHA v3 (lib/recaptcha.ts, once gate M5a's keys exist) and two sending limits, counted from the
// requests themselves: the same email 3 times a day to one operator, and 20 an hour to one operator.

import "server-only";
import { and, count, eq, gt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { members, quoteRequests } from "@/lib/db/schema";
import { notifyChange } from "@/lib/pilot-light/notify";
import { memberView, type PortalMember } from "@/lib/portal";
import { passesRecaptcha } from "@/lib/recaptcha";

const PER_EMAIL_PER_DAY = 3;
const PER_OPERATOR_PER_HOUR = 20;

/** The operator whose page this is, or null for an address that isn't anyone's. */
export async function requestPage(slug: string): Promise<{ id: string; member: PortalMember } | null> {
  if (!/^[a-z0-9-]{1,70}$/.test(slug)) return null;
  const [m] = await db.select().from(members).where(eq(members.pageSlug, slug)).limit(1);
  return m ? { id: m.id, member: memberView(m) } : null;
}

export type RequestInput = { name: string; email: string; phone: string | null; address: string; note: string | null; token: string | null };
export type RequestResult = "sent" | "gone" | "bot" | "email_limit" | "busy";

export async function sendRequest(slug: string, input: RequestInput): Promise<RequestResult> {
  const page = await requestPage(slug);
  if (!page) return "gone";
  if (!(await passesRecaptcha(input.token, "request"))) return "bot";
  const email = input.email.toLowerCase();
  const [[byEmail], [byHour]] = await Promise.all([
    db
      .select({ n: count() })
      .from(quoteRequests)
      .where(and(eq(quoteRequests.memberId, page.id), sql`lower(${quoteRequests.email}) = ${email}`, gt(quoteRequests.createdAt, sql`now() - interval '1 day'`))),
    db
      .select({ n: count() })
      .from(quoteRequests)
      .where(and(eq(quoteRequests.memberId, page.id), gt(quoteRequests.createdAt, sql`now() - interval '1 hour'`))),
  ]);
  if (byEmail.n >= PER_EMAIL_PER_DAY) return "email_limit";
  if (byHour.n >= PER_OPERATOR_PER_HOUR) return "busy";
  const [added] = await db
    .insert(quoteRequests)
    .values({ memberId: page.id, name: input.name, email, phone: input.phone, address: input.address, note: input.note })
    .returning({ id: quoteRequests.id });
  await notifyChange({ type: "quote_request.received", ref: { table: "quote_requests", id: added.id }, key: `quote_request:${added.id}` }).catch(() => {});
  return "sent";
}
