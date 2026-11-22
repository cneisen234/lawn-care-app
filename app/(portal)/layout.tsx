// The pages a member's customers open (an invoice, a quote, a request): never the App's marketing menu. Each page shows
// the member's own name and logo (PortalPage), over the App's look.

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return <main className="flex-1 bg-[var(--cream)] px-4 py-8 md:py-12">{children}</main>;
}
