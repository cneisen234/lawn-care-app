// The frame of a page a member's customer opens: the member's own logo and name on top, how to reach them and the
// App's quiet credit at the bottom. THE design pattern for what's between: cards with a title and tidy rows.

import type { ReactNode } from "react";
import { LenaForCustomers } from "@/lib/pilot-light";
import { site } from "@/lib/site";
import type { PortalMember } from "@/lib/portal";

/** `direct`: a page reached without an email (the request page), so how to reach them is their phone and email. */
export function PortalPage({ member, direct = false, children }: { member: PortalMember; direct?: boolean; children: ReactNode }) {
  return (
    // With their chat on, room at the bottom so its button never sits over the footer.
    <div className={`mx-auto w-full max-w-xl ${member.chat ? "pb-20" : ""}`}>
      <header className="mb-6 flex items-center gap-3">
        {member.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- the member's own logo, any host they uploaded it to
          <img src={member.logoUrl} alt="" width={48} height={48} className="h-12 w-12 rounded-xl object-cover" />
        ) : null}
        <p className="font-[family-name:var(--font-zilla)] text-xl font-bold text-[var(--charcoal)]">{member.businessName}</p>
      </header>
      <div className="space-y-4">{children}</div>
      <footer className="mt-8 space-y-1 text-sm text-[var(--ash)]">
        {direct ? (
          <p>
            Questions? {member.phone ? <>Call <a href={`tel:${member.phone.replace(/[^\d+]/g, "")}`} className="underline">{member.phone}</a> or email </> : <>Email </>}
            <a href={`mailto:${member.email}`} className="underline break-all">
              {member.email}
            </a>
            .
          </p>
        ) : (
          <p>
            Questions? Reply to the email from {member.businessName}
            {member.phone ? <>, or call <a href={`tel:${member.phone.replace(/[^\d+]/g, "")}`} className="underline">{member.phone}</a></> : null}.
          </p>
        )}
        <p className="text-xs text-[var(--stone)] print:hidden">Sent through {site.name}</p>
      </footer>
      {/* Their chat (plan.md Step 14c), when they've turned it on: signed as theirs. */}
      {member.chat ? <LenaForCustomers member={member.id} /> : null}
    </div>
  );
}

/** A card: its title (and what sits beside it), then what's under it. */
export function PortalCard({ title, aside, children }: { title?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="card-sign p-5 print:shadow-none">
      {title || aside ? (
        <div className="mb-2 flex items-start justify-between gap-3">
          {title ? <h2 className="font-[family-name:var(--font-zilla)] text-2xl font-bold leading-tight text-[var(--charcoal)]">{title}</h2> : <span />}
          {aside}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** One row: a quiet label on the left, the value on the right. */
export function PortalRow({ label, sub, children, strong = false }: { label: ReactNode; sub?: ReactNode; children: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-[var(--border)] py-2.5 first:border-t-0">
      <span className="min-w-0 text-[var(--ash)]">
        {label}
        {sub ? <span className="block text-xs text-[var(--stone)]">{sub}</span> : null}
      </span>
      <span className={`min-w-0 text-right break-words tabular-nums ${strong ? "font-semibold text-[var(--charcoal)]" : "text-[var(--charcoal)]"}`}>{children}</span>
    </div>
  );
}

/** A status tag. */
export function Tag({ tone, children }: { tone: "plain" | "good" | "warn"; children: ReactNode }) {
  const c = tone === "good" ? "bg-[var(--forest-soft)] text-[var(--forest-deep)]" : tone === "warn" ? "bg-[var(--tan-soft)] text-[var(--charcoal)]" : "bg-[var(--bone)] text-[var(--ash)]";
  return <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-semibold ${c}`}>{children}</span>;
}
