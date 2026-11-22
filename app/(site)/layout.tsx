// The App's marketing pages: its menu and footer.

import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";

export default function SiteLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <Navigation />
      <main className="flex-1">{children}</main>
      <Footer />
    </>
  );
}
