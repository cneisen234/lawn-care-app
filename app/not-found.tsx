// What any address that doesn't exist shows, in the App's brand: a mistyped page, and a customer's old invoice or
// quote link. It sits outside the marketing frame (a member's customer may land here), so it carries the mark
// itself, in the site's short-page frame.

import Link from "next/link";
import Logo from "@/components/Logo";
import { PlainPage } from "./(site)/_components/plain-page";
import { site } from "@/lib/site";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className="flex flex-1 flex-col">
      <PlainPage
        fill
        title="We couldn’t find that page"
        intro="The link may be out of date."
        top={<Logo size={52} />}
      >
        <Link href="/" className="btn-primary w-full">
          Go to {site.name}
        </Link>
      </PlainPage>
    </div>
  );
}
