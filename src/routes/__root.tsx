import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { LocalUserGuard } from "@/lib/auth/local-user-guard";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import { SkipLink } from "@/components/site/skip-link";
// A side-effect import, not `?url`, so the stylesheet is route CSS in the Start manifest,
// which `inlineCss` in vite.config.ts renders as a <style> in the SSR HTML.
import "../styles.css";
import plexSans400 from "@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2?url";
import plexSans500 from "@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2?url";
import { THEME_BOOT_SCRIPT } from "@/lib/appearance";
import { EARLY_TAP_SCRIPT } from "@/lib/early-tap";
import { NotFound } from "@/components/site/not-found";
import { PAGES, pageTitle } from "@/lib/page-head";
import { useIsDesktop } from "@/lib/use-is-desktop";

const APP_NAME = "Aperture";
const TITLE = "Aperture: open-source, deterministic checks for AI agents' pull requests";
const OG_TITLE = "Aperture: checks for AI agents' pull requests";
const DESCRIPTION =
  "Paste a public pull request, or add one GitHub Action step. Deterministic checks say what the agent got wrong, and what they could not check.";

/** Below the title bar of the editor and of every other page. */
const PHONE_MESSAGES = { top: "calc(3.75rem + env(safe-area-inset-top))" };

type ToasterProps = ComponentProps<(typeof import("sonner"))["Toaster"]>;

/**
 * The toast host (sonner, with its own stylesheet) loads after first paint.
 * sonner keeps a toast made before the host mounts and shows it once the host
 * subscribes, so nothing is lost while it loads.
 */
function ToastHost() {
  const desktop = useIsDesktop();
  const [theme, setTheme] = useState<"light" | "dark">("dark");
  const [Toaster, setToaster] = useState<((props: ToasterProps) => ReactNode) | null>(null);
  useEffect(() => {
    let cancelled = false;
    void import("sonner").then((m) => {
      if (!cancelled) setToaster(() => m.Toaster as (props: ToasterProps) => ReactNode);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    const sync = () =>
      setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  if (!Toaster) return null;
  return (
    <Toaster
      theme={theme}
      // A phone has its navigation, "Not saved" and Composer's buttons at the bottom.
      position={desktop ? "bottom-right" : "top-right"}
      offset={PHONE_MESSAGES}
      mobileOffset={PHONE_MESSAGES}
      toastOptions={{
        className: "font-sans",
        style: {
          background: "var(--color-elevated)",
          border: "1px solid var(--color-border)",
          color: "var(--color-fg)",
        },
      }}
    />
  );
}

/**
 * Chat heads and Ctrl/⌘+J load after first paint. They pull in bot chat,
 * private chat, and markdown preview used by the editor, which the landing
 * pages do not need in order to paint.
 */
function SiteBotChrome() {
  const [chrome, setChrome] = useState<ReactNode>(null);
  useEffect(() => {
    let cancelled = false;
    void import("@/components/bot/site-bot-chrome").then((m) => {
      if (!cancelled) setChrome(<m.SiteBotChrome />);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return chrome;
}

export const Route = createRootRoute({
  notFoundComponent: NotFound,
  head: ({ matches }) => {
    // Only the root matched: an address with no page, whose not-found component cannot set its own head.
    const missing = matches.length <= 1;
    return {
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        { title: missing ? pageTitle("notFound") : TITLE },
        { name: "description", content: missing ? PAGES.notFound.description : DESCRIPTION },
        { property: "og:type", content: "website" },
        { property: "og:site_name", content: APP_NAME },
        { property: "og:title", content: OG_TITLE },
        { property: "og:description", content: DESCRIPTION },
        { property: "og:image", content: "https://aperturesais.grok.me/og.jpg?v=2" },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: OG_TITLE },
        { name: "twitter:description", content: DESCRIPTION },
        { name: "twitter:image", content: "https://aperturesais.grok.me/og.jpg?v=2" },
        { name: "theme-color", content: "#09090b" },
      ],
      links: [
        { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
        { rel: "manifest", href: "/__grok/manifest.webmanifest" },
        { rel: "apple-touch-icon", href: "/__grok/icon-180.png" },
        // Body text and every page heading: fetch them with the stylesheet, not after it.
        {
          rel: "preload",
          as: "font",
          type: "font/woff2",
          href: plexSans400,
          crossOrigin: "anonymous",
        },
        {
          rel: "preload",
          as: "font",
          type: "font/woff2",
          href: plexSans500,
          crossOrigin: "anonymous",
        },
      ],
    };
  },
  component: () => (
    <html lang="en" className="antialiased" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script
          dangerouslySetInnerHTML={{
            __html: THEME_BOOT_SCRIPT,
          }}
        />
        <script dangerouslySetInnerHTML={{ __html: EARLY_TAP_SCRIPT }} />
      </head>
      <body className="bg-bg text-fg">
        <PreviewHostBridge />
        <SkipLink />
        <AuthProvider>
          <LocalUserGuard />
          <Outlet />
          <SiteBotChrome />
          <ToastHost />
        </AuthProvider>
        <Scripts />
      </body>
    </html>
  ),
});
