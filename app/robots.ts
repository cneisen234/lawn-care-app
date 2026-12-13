// Search engines: the public pages, never a client's own links (each is private to the client it was emailed to).

import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { getSiteUrl } from "@/lib/env";

export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/invoice/", "/quote/", "/pay/", "/get-paid/", "/history/", "/billing/open"] },
    sitemap: `${getSiteUrl()}/sitemap.xml`,
  };
}
