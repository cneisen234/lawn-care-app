// An operator's request page (plan.md Step 14b), the link they share: a visitor asks for a quote, in the operator's
// own name and logo. An address that isn't any operator's shows "not found".

import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getRecaptcha } from "@/lib/env";
import { requestPage } from "@/lib/requests";
import { PortalCard, PortalPage } from "../../_components/portal-page";
import { RequestForm } from "./form";

export const metadata = { title: "Request a quote" };

async function Request({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { slug } = await params;
  const page = await requestPage(slug);
  if (!page) notFound();
  return (
    <PortalPage member={page.member} direct>
      <PortalCard title="Request a quote">
        <RequestForm slug={slug} business={page.member.businessName} siteKey={getRecaptcha()?.siteKey ?? null} />
      </PortalCard>
    </PortalPage>
  );
}

export default function Page({ params }: PageProps<"/request/[slug]">) {
  return (
    <Suspense fallback={<div className="mx-auto h-96 w-full max-w-xl" />}>
      <Request params={params} />
    </Suspense>
  );
}
