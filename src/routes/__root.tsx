import { useEffect, useState } from "react";
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import { Toaster } from "sonner";
// A side-effect import, not `?url`, so the stylesheet is route CSS in the Start manifest,
// which `inlineCss` in vite.config.ts renders as a <style> in the SSR HTML.
import "../styles.css";
import { THEME_BOOT_SCRIPT } from "@/lib/appearance";
import { NotFound } from "@/components/site/not-found";
import { BotBubbles } from "@/components/bot/bot-bubbles";
import { SummonBot } from "@/components/bot/summon";
import { PAGES, pageTitle } from "@/lib/page-head";

const APP_NAME = "Aperture";
const TITLE = "Aperture: open-source, deterministic checks for AI agents' pull requests";
const OG_TITLE = "Aperture: checks for AI agents' pull requests";
const DESCRIPTION =
  "Paste a public pull request, or add one GitHub Action step. Deterministic checks say what the agent got wrong, and what they could not check.";

function ToastHost() {
  const [theme, setTheme] = useState<"light" | "dark">("dark");
  useEffect(() => {
    const sync = () =>
      setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  return (
    <Toaster
      theme={theme}
      position="bottom-right"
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
        { property: "og:image", content: "/og.jpg" },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: OG_TITLE },
        { name: "twitter:description", content: DESCRIPTION },
        { name: "twitter:image", content: "/og.jpg" },
        { name: "theme-color", content: "#09090b" },
      ],
      links: [
        { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
        { rel: "manifest", href: "/__grok/manifest.webmanifest" },
        { rel: "apple-touch-icon", href: "/__grok/icon-180.png" },
        {
          rel: "preconnect",
          href: "https://fonts.googleapis.com",
        },
        {
          rel: "preconnect",
          href: "https://fonts.gstatic.com",
          crossOrigin: "anonymous",
        },
        {
          rel: "preload",
          as: "style",
          href: "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:ital,wght@0,400;0,500;0,600;1,400&display=swap",
        },
        {
          rel: "stylesheet",
          href: "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:ital,wght@0,400;0,500;0,600;1,400&display=swap",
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
      </head>
      <body className="bg-bg text-fg">
        <PreviewHostBridge />
        <AuthProvider>
          <Outlet />
          <BotBubbles />
          <SummonBot />
          <ToastHost />
        </AuthProvider>
        <Scripts />
      </body>
    </html>
  ),
});
