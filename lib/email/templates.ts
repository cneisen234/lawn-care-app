// The emails a member's customer gets: an invoice, a payment reminder, a quote. Each in the member's own name and
// logo, on the App's look (Forest & Stone), in THE design pattern: one card, its title, tidy rows (a quiet label on
// the left, the value on the right), one button. No explaining: the card says it. Every value is escaped; tables
// and inline styles, because that's what email clients render.

import { site } from "@/lib/site";
import { day, money, period } from "@/lib/format";

export type Sender = { businessName: string; logoUrl: string | null };
export type Row = { label: string; value: string };

const C = { page: "#F1EDE1", card: "#F8F5EC", edge: "#1C3323", ink: "#282722", muted: "#837E72", line: "#E4DCCB", button: "#2B4A34", buttonText: "#F8F5EC" };
const SERIF = "'Zilla Slab', Georgia, 'Times New Roman', serif";
const SANS = "'Nunito Sans', -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

/** "… to reach Green Acres Lawn Co." without a second full stop. */
const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export { money, day } from "@/lib/format";

/** The App's own email to a member (their billing link), not a member's to their customer: nobody to reply to. */
const fromApp = (from: Sender) => from.businessName === site.name && !from.logoUrl;

/** `intro`: a short paragraph under the title (a visit moved); `button`: none when there's nothing to open. */
function card(from: Sender, title: string, rows: Row[], button: { label: string; href: string } | null, intro?: string): string {
  const logo = from.logoUrl && /^https:\/\//.test(from.logoUrl) ? `<img src="${esc(from.logoUrl)}" alt="" width="48" height="48" style="display:block;width:48px;height:48px;border-radius:10px;object-fit:cover;margin:0 0 12px 0">` : "";
  // A long value (an address) goes under its label, as the app's own forms do; a short one sits on the right.
  const lines = rows
    .map((r, i) => {
      const top = i ? `border-top:1px solid ${C.line};` : "";
      return r.value.length > 26
        ? `<tr><td colspan="2" style="padding:10px 0;${top}">
            <div style="font:15px ${SANS};color:${C.muted}">${esc(r.label)}</div>
            <div style="font:600 15px/1.4 ${SANS};color:${C.ink};margin-top:2px">${esc(r.value)}</div>
          </td></tr>`
        : `<tr>
            <td style="padding:10px 0;${top}font:15px ${SANS};color:${C.muted}">${esc(r.label)}</td>
            <td align="right" style="padding:10px 0;${top}font:600 15px ${SANS};color:${C.ink}">${esc(r.value)}</td>
          </tr>`;
    })
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:${C.page}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page}"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:${C.card};border:2px solid ${C.edge};border-radius:18px">
    <tr><td style="padding:28px 24px 8px 24px">
      ${logo}
      <div style="font:600 15px ${SANS};color:${C.muted}">${esc(from.businessName)}</div>
      <div style="font:700 24px/1.25 ${SERIF};color:${C.ink};margin-top:4px">${esc(title)}</div>
    </td></tr>
    ${intro ? `<tr><td style="padding:8px 24px ${rows.length || button ? "4px" : "28px"} 24px;font:15px/1.5 ${SANS};color:${C.ink}">${esc(intro)}</td></tr>` : ""}
    ${rows.length ? `<tr><td style="padding:8px 24px 4px 24px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${lines}</table>
    </td></tr>` : ""}
    ${button ? `<tr><td style="padding:16px 24px 28px 24px">
      <a href="${esc(button.href)}" style="display:inline-block;background:${C.button};color:${C.buttonText};font:600 16px ${SANS};text-decoration:none;padding:12px 22px;border-radius:999px">${esc(button.label)}</a>
    </td></tr>` : ""}
  </table>
  <div style="max-width:520px;font:12px/1.5 ${SANS};color:${C.muted};padding:14px 8px 0 8px">${fromApp(from) ? `Sent by ${esc(site.name)}.` : `Reply to this email to reach ${esc(sentence(from.businessName))}<br>Sent through ${esc(site.name)}.`}</div>
</td></tr></table>
</body></html>`;
}

const text = (from: Sender, title: string, rows: Row[], button: { label: string; href: string } | null, intro?: string) =>
  [from.businessName, "", title, "", ...(intro ? [intro, ""] : []), ...rows.map((r) => `${r.label}: ${r.value}`), ...(rows.length ? [""] : []), ...(button ? [`${button.label}: ${button.href}`, ""] : []), fromApp(from) ? `Sent by ${site.name}.` : `Reply to this email to reach ${sentence(from.businessName)}`].join("\n");

export type Rendered = { subject: string; html: string; text: string };

const rendered = (subject: string, from: Sender, title: string, rows: Row[], button: { label: string; href: string } | null, intro?: string): Rendered => ({
  subject,
  html: card(from, title, rows, button, intro),
  text: text(from, title, rows, button, intro),
});

/** `autopay`: the client's autopay is on (plan.md Step 13b), so the email says which card and the day, and how to skip it. */
export function invoiceEmail(
  from: Sender,
  inv: { number: number; totalCents: number; dueOn: string | null; periodStart: string | null; periodEnd: string | null },
  link: string,
  autopay: { card: string; on: string } | null = null,
): Rendered {
  const covers = period(inv.periodStart, inv.periodEnd);
  const rows: Row[] = [
    { label: "Amount due", value: money(inv.totalCents) },
    ...(inv.dueOn ? [{ label: "Due", value: day(inv.dueOn) }] : []),
    ...(covers ? [{ label: "For", value: covers }] : []),
    ...(autopay ? [{ label: "Autopay", value: `${autopay.card} on ${day(autopay.on)}` }] : []),
  ];
  const intro = autopay ? `Autopay will pay this with ${autopay.card} on ${day(autopay.on)}. To pay another way, or skip autopay for this one, open the invoice.` : undefined;
  return rendered(`Invoice #${inv.number} from ${from.businessName}`, from, `Invoice #${inv.number}`, rows, { label: "View invoice", href: link }, intro);
}

/** A receipt for a charge to the client's saved card made without them there: by autopay, or by the business (Step 13b). */
export function cardChargedEmail(from: Sender, c: { number: number; amountCents: number; card: string; autopay: boolean }, link: string): Rendered {
  const intro = c.autopay ? `Autopay paid invoice #${c.number} with ${c.card}.` : `${sentence(`${from.businessName} charged ${c.card} for invoice #${c.number}`)}`;
  return rendered(`Receipt: invoice #${c.number} paid`, from, "Paid. Thank you!", [{ label: "Paid", value: money(c.amountCents) }, { label: "Card", value: c.card }], { label: "View invoice", href: link }, intro);
}

/** Autopay's charge didn't go through (Step 13b): nothing was charged, it isn't tried again, and how to pay. */
export function autopayFailedEmail(from: Sender, c: { number: number; amountCents: number; card: string; reason: string; dueOn: string | null }, link: string): Rendered {
  const why = c.reason.replace(/[.\s]*$/, "");
  return rendered(
    `Autopay didn't go through for invoice #${c.number}`,
    from,
    "Autopay didn't go through",
    [{ label: "Amount due", value: money(c.amountCents) }, ...(c.dueOn ? [{ label: "Due", value: day(c.dueOn) }] : [])],
    { label: "Pay invoice", href: link },
    `We tried to pay invoice #${c.number} with ${c.card}, but it didn't go through (${why.charAt(0).toLowerCase()}${why.slice(1)}). Nothing was charged, and it won't be tried again. You can pay it from the invoice.`,
  );
}

export function reminderEmail(from: Sender, inv: { number: number; totalCents: number; dueOn: string | null }, link: string): Rendered {
  const rows: Row[] = [{ label: "Amount due", value: money(inv.totalCents) }, ...(inv.dueOn ? [{ label: "Was due", value: day(inv.dueOn) }] : [])];
  return rendered(`Reminder: invoice #${inv.number} is past due`, from, `Invoice #${inv.number} is past due`, rows, { label: "View invoice", href: link });
}

export function quoteEmail(from: Sender, quote: { totalCents: number; address: string | null }, link: string): Rendered {
  const rows: Row[] = [{ label: "Quote", value: money(quote.totalCents) }, ...(quote.address ? [{ label: "For", value: quote.address }] : [])];
  return rendered(`Your quote from ${from.businessName}`, from, "Your quote", rows, { label: "View quote", href: link });
}

/**
 * A visit moved to another day (lawn-care-app/plan.md Step 17): sent only when the member presses Email in Pilot Light,
 * never on its own. The wording the user approved (2026-11-22): weather as the reason only when Weather moved it.
 */
export function visitMovedEmail(from: Sender, v: { name: string | null; address: string | null; to: string; weather: boolean }): Rendered {
  const when = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" }).format(new Date(`${v.to}T12:00:00Z`));
  const first = v.name?.trim().split(/\s+/)[0];
  const intro = `${first ? `Hi ${first}, ` : ""}${v.weather ? `${first ? "due" : "Due"} to the weather we` : `${first ? "we" : "We"}`} had to reschedule your visit${v.address ? ` at ${v.address}` : ""}. You're now scheduled for ${when}. Reply to this email if that day doesn't work.`;
  return rendered(`You're now scheduled for ${when}`, from, `You're now scheduled for ${when}`, [], null, intro);
}

/** A member's billing link (plan.md Step 21, Part 3), from the App itself: asked for on the site's Billing page. */
export function billingLinkEmail(link: string, minutes: number): Rendered {
  return rendered(
    `Your ${site.name} billing link`,
    { businessName: site.name, logoUrl: null },
    "Your billing link",
    [],
    { label: "Open billing", href: link },
    `Update your card, see your receipts or renew. The link works for ${minutes} minutes. If you didn't ask for it, you can ignore this email.`,
  );
}
