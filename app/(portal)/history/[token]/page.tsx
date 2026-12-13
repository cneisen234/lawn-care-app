// A client's history with one member (Josh's feature 11), from the link on an invoice they were emailed: the
// invoices they were sent (each opens its own page), their saved card (plan.md Step 13b) and their visits, newest first. In the member's name and logo;
// nothing to sign in to. A link that isn't one this site made shows "not found".

import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { portalHistory } from "@/lib/portal";
import { day, money, period } from "@/lib/format";
import { PortalCard, PortalPage, PortalRow } from "../../_components/portal-page";
import { SavedCardControls } from "./card";

export const metadata = { title: "Your visits and invoices", robots: { index: false } };

const STATUS = { due: "Due", overdue: "Overdue", paid: "Paid", void: "Void" } as const;

async function History({ params }: { params: Promise<{ token: string }> }) {
  // Per visit: what's owed now.
  await connection();
  const { token } = await params;
  const h = await portalHistory(token);
  if (!h) notFound();
  // The address only when they have more than one place.
  const places = new Set(h.visits.map((v) => v.address).filter(Boolean)).size;
  return (
    <PortalPage member={h.member}>
      <PortalCard title="Invoices">
        <div>
          {h.invoices.map((inv) => {
            const open = inv.status === "due" || inv.status === "overdue";
            return (
              <PortalRow
                key={inv.number}
                label={
                  <Link href={`/invoice/${inv.token}`} className="font-medium text-[var(--charcoal)] underline">
                    Invoice #{inv.number}
                  </Link>
                }
                sub={[period(inv.periodStart, inv.periodEnd), open && inv.dueOn ? `${STATUS[inv.status]} ${day(inv.dueOn)}` : STATUS[inv.status]].filter(Boolean).join(", ")}
              >
                {money(open ? inv.owedCents : inv.totalCents)}
              </PortalRow>
            );
          })}
        </div>
      </PortalCard>

      {/* Their saved card (plan.md Step 13b), when they chose to save one: Remove, and autopay (theirs alone). */}
      {h.card ? (
        <PortalCard title="Saved card">
          <PortalRow label={h.card.label}>{h.card.expires ? `Expires ${h.card.expires}` : null}</PortalRow>
          <SavedCardControls token={token} label={h.card.label} autopay={h.card.autopay} businessName={h.member.businessName} />
        </PortalCard>
      ) : null}

      {h.visits.length ? (
        <PortalCard title="Visits">
          <div>
            {h.visits.map((v, i) => (
              <PortalRow key={i} label={day(v.date)} sub={places > 1 && v.address ? v.address : undefined}>
                {v.services.join(", ") || "Visit"}
              </PortalRow>
            ))}
          </div>
        </PortalCard>
      ) : null}
    </PortalPage>
  );
}

export default function Page({ params }: PageProps<"/history/[token]">) {
  return (
    <Suspense fallback={<div className="mx-auto h-96 w-full max-w-xl" />}>
      <History params={params} />
    </Suspense>
  );
}
