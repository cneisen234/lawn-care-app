// The frame of the site's short task pages (Sign up, Check your email, Billing): a soft lawn-green wash, the
// heading and a line under it, what the page is for in a sign-style card, and the grass edge at the foot.

import type { ReactNode } from "react";
import GrassEdge from "@/components/GrassEdge";

/** `top`: a mark above the heading (a page shown without the site's menu). `fill`: the frame reaches the screen's foot. */
export function PlainPage({ title, intro, top, fill = false, children }: { title: string; intro?: ReactNode; top?: ReactNode; fill?: boolean; children?: ReactNode }) {
  return (
    <section className={`relative overflow-hidden ${fill ? "flex-1" : ""}`}>
      <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(180deg, var(--forest-soft) 0%, var(--cream) 70%)", opacity: 0.75 }} />
      <div className="container relative mx-auto px-4 pb-24 pt-14 md:pb-32 md:pt-20">
        <div className="mx-auto max-w-md">
          {top ? <div className="mb-6 flex justify-center">{top}</div> : null}
          <h1 className="text-center text-4xl leading-[1.05] md:text-5xl">{title}</h1>
          {intro ? (
            <p className="mx-auto mt-3 max-w-sm text-center" style={{ color: "var(--ash)" }}>
              {intro}
            </p>
          ) : null}
          {children ? <div className="card-sign mt-8 p-5 md:p-6">{children}</div> : null}
        </div>
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0">
        <GrassEdge height={40} />
      </div>
    </section>
  );
}
