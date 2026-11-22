// Lena for customers on the site (plan.md Section 3F, Step 38). Put
// <LenaForCustomers /> once in the root layout: it adds Lena's chat only while
// the add-on is on, and renders nothing otherwise. The chat itself is served by
// Pilot Light; its key, signed with the site's secret, tells Pilot Light the
// chat was added by this site.
//
// A SaaS product's member's own pages (one operator's request page, say): pass `member`, their id, and the chat
// is that member's, with their name, their records and their own choice of chat; that's signed too, so a visitor
// can't open another member's.

import { isAddonOn } from "./addons";
import { pilotLight, siteSecret } from "./config";
import { memberWidgetKey, widgetKey } from "./signature";

export async function LenaForCustomers({ member }: { member?: string } = {}) {
  const target = pilotLight();
  if (!target || !(await isAddonOn("lena_customers"))) return null;
  return (
    <script
      src={`${target.url}/embed/lena.js`}
      data-business={target.businessId}
      data-key={widgetKey(siteSecret(), target.businessId)}
      {...(member ? { "data-member": member, "data-member-key": memberWidgetKey(siteSecret(), target.businessId, member) } : {})}
      async
    />
  );
}
