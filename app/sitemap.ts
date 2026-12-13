// The App's own public pages: the home page, and Sign up once sign-ups are open (gate M10; before then the page
// doesn't exist). Client links (invoices, quotes, history, payments) and operators' request pages are never listed.
// Read at request time: the site's address comes from Vercel on the live site (lib/env.ts).

import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { getSignup, getSiteUrl } from "@/lib/env";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const site = getSiteUrl();
  return [{ url: site }, ...(getSignup() ? [{ url: `${site}/signup` }] : [])];
}
