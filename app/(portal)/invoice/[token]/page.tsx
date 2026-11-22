// An invoice, from the link in its email (plan.md Step 14): what's owed and for what, its payments, Pay and Print.
// In the member's name and logo; nothing to sign in to. A link that isn't one this site emailed shows "not found".

import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { portalInvoice } from "@/lib/portal";
import { day, money, period } from "@/lib/format";
import { PortalCard, PortalPage, PortalRow, Tag } from "../../_components/portal-page";
import { InvoiceButtons } from "./controls";

export const metadata = { title: "Invoice", robots: { index: false } };

const STATUS = { due: { label: "Due", tone: "plain" }, overdue: { label: "Overdue", tone: "warn" }, paid: { label: "Paid", tone: "good" }, void: { label: "Void", tone: "plain" } } as const;
const METHOD: Record<string, string> = { cash: "Cash", check: "Check", bank_transfer: "Bank transfer", other: "Other" };
const when = (d: Date | null) => (d ? day(d.toISOString()) : null);

async function Invoice({ params }: { params: Promise<{ token: string }> }) {
  // Per visit: what's owed now.
  await connection();
  const { token } = await params;
  const inv = await portalInvoice(token);
  if (!inv) notFound();
  const s = STATUS[inv.status];
  const covers = period(inv.periodStart, inv.periodEnd);
  const paidCents = inv.payments.reduce((n, p) => n + p.amountCents - p.refundedCents, 0);
  return (
    <PortalPage member={inv.member}>
      <PortalCard title={`Invoice #${inv.number}`} aside={<Tag tone={s.tone}>{s.label}</Tag>}>
        <p className="mb-2 font-[family-name:var(--font-zilla)] text-4xl font-bold tabular-nums text-[var(--charcoal)]">{money(inv.status === "paid" ? inv.totalCents : inv.owedCents)}</p>
        <div>
          {inv.status !== "paid" && inv.status !== "void" && inv.dueOn ? <PortalRow label="Due">{day(inv.dueOn)}</PortalRow> : null}
          {covers ? <PortalRow label="Covers">{covers}</PortalRow> : null}
          {inv.clientName ? <PortalRow label="Billed to">{inv.clientName}</PortalRow> : null}
        </div>
        <InvoiceButtons token={token} canPay={inv.canPay} />
      </PortalCard>

      <PortalCard title="What it's for">
        <div>
          {inv.lines.map((l, i) => (
            <PortalRow key={i} label={l.description} sub={[l.date ? day(l.date) : null, l.quantity !== 1 ? `${l.quantity} × ${money(l.unitCents)}` : null].filter(Boolean).join(" · ") || undefined}>
              {money(l.amountCents)}
            </PortalRow>
          ))}
        </div>
        <div className="mt-3 border-t-2 border-[var(--forest-deep)] pt-1">
          {/* Subtotal and tax only when there's tax: otherwise they'd just repeat the total. */}
          {inv.taxCents > 0 ? <PortalRow label="Subtotal">{money(inv.subtotalCents)}</PortalRow> : null}
          {inv.taxCents > 0 ? <PortalRow label={`Tax (${(inv.taxRateBp / 100).toLocaleString("en-US", { maximumFractionDigits: 3 })}%)`}>{money(inv.taxCents)}</PortalRow> : null}
          <PortalRow label="Total" strong>
            {money(inv.totalCents)}
          </PortalRow>
          {paidCents > 0 ? <PortalRow label="Paid">−{money(paidCents)}</PortalRow> : null}
          {paidCents > 0 && inv.status !== "void" ? (
            <PortalRow label="Amount due" strong>
              {money(inv.owedCents)}
            </PortalRow>
          ) : null}
        </div>
      </PortalCard>

      {inv.payments.length ? (
        <PortalCard title="Payments">
          <div>
            {inv.payments.map((p, i) => (
              <PortalRow key={i} label={p.method ? METHOD[p.method] ?? "Other" : "Card"} sub={[when(p.paidAt), p.refunded ? "Refunded" : p.refundedCents > 0 ? `${money(p.refundedCents)} refunded` : null].filter(Boolean).join(" · ") || undefined}>
                {money(p.amountCents)}
              </PortalRow>
            ))}
          </div>
        </PortalCard>
      ) : null}
    </PortalPage>
  );
}

export default function Page({ params }: PageProps<"/invoice/[token]">) {
  return (
    <Suspense fallback={<div className="mx-auto h-96 w-full max-w-xl" />}>
      <Invoice params={params} />
    </Suspense>
  );
}
