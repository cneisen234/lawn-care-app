// Money and calendar days as a member's customers read them: the same in the emails and on the pages they open.

/** "$1,234.50". */
export const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

/** "Dec 16" (this year) or "Dec 16, 2027": a calendar day as written, never moved by a time zone. */
export function day(ymd: string): string {
  const [y, m, d] = ymd.slice(0, 10).split("-").map(Number);
  const sameYear = y === new Date().getFullYear();
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** "Nov 1–30" within a month, "Nov 24 – Dec 7" across two, one day as itself. */
export function period(start: string | null, end: string | null): string | null {
  if (!start || !end) return null;
  if (start === end) return day(start);
  return start.slice(0, 7) === end.slice(0, 7) ? `${day(start)}–${Number(end.slice(8, 10))}` : `${day(start)} – ${day(end)}`;
}
