import type { ReactNode } from "react";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteNav } from "@/components/site/site-nav";

/**
 * One look for every public page: the site bar and footer around it, one
 * container (the bar's own width and side padding, so a page's title starts
 * under the logo), and one hero: a small label, a left-aligned title at one
 * size on phones and on laptops, and a lead under it.
 */
export class SitePage {
  /** The site bar's container: max-w-6xl with its padding inside. */
  static readonly container = "mx-auto w-full max-w-6xl px-4 sm:px-5";
  static readonly main = SitePage.container + " py-14";
  /** A reading column inside the container, kept to a comfortable line length. */
  static readonly prose = "max-w-3xl";
  static readonly eyebrow = "text-xs font-medium tracking-[0.16em] text-subtle uppercase";
  static readonly title =
    "mt-4 text-left text-4xl font-medium tracking-tight text-balance sm:text-5xl";
  static readonly lead = "mt-4 max-w-2xl text-base leading-relaxed text-pretty text-muted";
}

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
