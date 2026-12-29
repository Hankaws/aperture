import type { ReactNode } from "react";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteNav } from "@/components/site/site-nav";

/** A public page on the site: its bar on top, its footer at the bottom. */
export function SiteShell({
  children,
  footer = true,
  className = "min-h-dvh bg-bg text-fg",
  frame,
}: {
  children: ReactNode;
  footer?: boolean;
  className?: string;
  /** Keeps a page in the same place as it moves between the site and the signed-in app. */
  frame?: {
    side: ReactNode;
    bar: ReactNode;
    columnClassName?: string;
    pageClassName?: string;
    navigation: "site" | "pending" | "none";
  };
}) {
  if (frame) {
    const site = frame.navigation === "site";
    return (
      <div className={className}>
        {frame.side}
        <div key="column" className={frame.columnClassName}>
          {frame.bar}
          {site && <SiteNav key="nav" />}
          {frame.navigation === "pending" && <div key="nav-place" aria-hidden className="h-14" />}
          <div key="page" className={frame.pageClassName}>
            {children}
          </div>
          {site && footer && <SiteFooter key="footer" />}
        </div>
      </div>
    );
  }
  return (
    <div className={className}>
      <SiteNav />
      {children}
      {footer && <SiteFooter />}
    </div>
  );
}
