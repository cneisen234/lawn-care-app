// A quote, from the link in its email (plan.md Step 14): what's included and the price, and the client's answer:
// approved with an e-signature, or declined. In the member's name and logo; nothing to sign in to.

import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { portalQuote } from "@/lib/portal";
import { day, money } from "@/lib/format";
import { PortalCard, PortalPage, PortalRow, Tag } from "../../_components/portal-page";
import { QuoteAnswer } from "./answer";

export const metadata = { title: "Quote", robots: { index: false } };

const count = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** How a line's price adds up, in the client's words: "11,886 sq ft at $2.59 per 1,000 sq ft", "2 hours at $38.79 an hour". */
function lineSays(l: { pricing: "hourly" | "per_visit" | "per_sqft"; quantity: number; rateCents: number }): string | undefined {
  if (l.pricing === "per_sqft") return `${count(l.quantity)} sq ft at ${money(l.rateCents)} per 1,000 sq ft`;
  if (l.quantity === 1) return undefined;
  if (l.pricing === "hourly") return `${count(l.quantity)} hours at ${money(l.rateCents)} an hour`;
  return `${count(l.quantity)} visits at ${money(l.rateCents)} a visit`;
}

async function Quote({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const q = await portalQuote(token);
  if (!q) notFound();
  const answered = q.answeredAt ? day(q.answeredAt.toISOString()) : null;
  return (
    <PortalPage member={q.member}>
      <PortalCard title="Quote" aside={q.status === "approved" ? <Tag tone="good">Approved</Tag> : q.status === "declined" ? <Tag tone="plain">Declined</Tag> : null}>
        <p className="mb-2 font-[family-name:var(--font-zilla)] text-4xl font-bold tabular-nums text-[var(--charcoal)]">{money(q.totalCents)}</p>
        <div>
          {q.address ? <PortalRow label="For">{q.address}</PortalRow> : null}
          {q.clientName ? <PortalRow label="Prepared for">{q.clientName}</PortalRow> : null}
        </div>
      </PortalCard>

      {q.lines.length ? (
        <PortalCard title="What's included">
          <div>
            {q.lines.map((l, i) => (
              <PortalRow key={i} label={l.name} sub={lineSays(l)}>
                {money(l.amountCents)}
              </PortalRow>
            ))}
          </div>
          <div className="mt-3 border-t-2 border-[var(--forest-deep)] pt-1">
            <PortalRow label="Total" strong>
              {money(q.totalCents)}
            </PortalRow>
          </div>
        </PortalCard>
      ) : null}

      {q.status === "open" ? (
        <PortalCard title="Approve this quote">
          <QuoteAnswer token={token} total={money(q.totalCents)} />
        </PortalCard>
      ) : (
        <PortalCard>
          <div>
            <PortalRow label={q.status === "approved" ? "Approved" : "Declined"}>{answered}</PortalRow>
            {q.status === "approved" && q.signedName ? (
              <PortalRow label="Signed by">
                <span className="font-[family-name:var(--font-caveat)] text-2xl">{q.signedName}</span>
              </PortalRow>
            ) : null}
          </div>
        </PortalCard>
      )}
    </PortalPage>
  );
}

export default function Page({ params }: PageProps<"/quote/[token]">) {
  return (
    <Suspense fallback={<div className="mx-auto h-96 w-full max-w-xl" />}>
      <Quote params={params} />
    </Suspense>
  );
}
