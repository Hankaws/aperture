import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { defineConfig, loadEnv } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";
// @ts-expect-error JS plugin alongside the TS vite config
import { grokPwaPlugin } from "./scripts/grok-pwa-plugin.mjs";
// @ts-expect-error JS plugin alongside the TS vite config
import { appEnvPlugin } from "./scripts/app-env-plugin.mjs";
import { isMigrationFile } from "./scripts/migration-plan.mjs";
import { portableNitroOptions } from "./scripts/portable-node-config.mjs";
import { assertCommunityDeployment } from "./scripts/community-deployment.mjs";
// @ts-expect-error JS plugin alongside the TS vite config
import { olderServerPlugin } from "./scripts/older-server-plugin.mjs";

/** The files `src/lib/db.ts` globs — same directory, same non-recursive scope. */
function hasGlobbedMigrations(root: string): boolean {
  try {
    return readdirSync(join(root, "migrations")).some(isMigrationFile);
  } catch {
    return false;
  }
}

/**
 * Finish PGLite bootstrap during dev-server setup (before traffic). Vite awaits
 * async `configureServer` hooks. Production: `src/lib/db` kicks `ensureDbReady`
 * on import.
 *
 * Vite awaiting the hook puts this on time-to-first-render, so an app with no
 * migrations — no schema to apply — skips it entirely rather than paying for a
 * PGLite instance it never queries.
 */
function pgliteBootstrapPlugin(): Plugin {
  return {
    name: "app-builder:pglite-bootstrap",
    apply: "serve",
    async configureServer(server) {
      if (!hasGlobbedMigrations(server.config.root)) return;
      try {
        const mod = (await server.ssrLoadModule("/src/lib/db.ts")) as {
          ensureDbReady?: () => Promise<void>;
        };
        if (typeof mod.ensureDbReady === "function") {
          await mod.ensureDbReady();
        }
      } catch (err) {
        console.error("[app-builder] DB bootstrap failed:", err);
        throw err;
      }
    },
  };
}

/**
 * Live-preview OAuth popup — handled HERE so the agent never has to create a
 * `/auth/popup` route (and cannot break it by scaffolding a React page that
 * paints the full app shell in the popup).
 *
 * `signIn` (client.ts) opens `/auth/popup?providerId=…` in a top-level window.
 * This middleware runs before TanStack Start, calls `handleAuthPopupRequest`,
 * and returns the 302 / completion HTML. Deployed apps do not use the popup
 * (full-page OAuth redirect), so `apply: "serve"` is enough.
 */
function authPopupPlugin(): Plugin {
  return {
    name: "app-builder:auth-popup",
    apply: "serve",
    configureServer(server) {
      // Register immediately (not in a returned post-hook) so we run BEFORE
      // TanStack Start / the SPA HTML fallback. A model-authored
      // `src/routes/auth/popup.tsx` React page must never win this path.
      server.middlewares.use(async (req, res, next) => {
        try {
          const rawUrl = req.url ?? "";
          const pathOnly = rawUrl.split("?", 1)[0] ?? "";
          if (pathOnly !== "/auth/popup") {
            next();
            return;
          }
          if ((req.method ?? "GET").toUpperCase() !== "GET") {
            res.statusCode = 405;
            res.setHeader("content-type", "text/plain; charset=utf-8");
            res.end("Method Not Allowed");
            return;
          }

          const host = String(
            req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost:8080",
          );
          const proto = String(
            req.headers["x-forwarded-proto"] ??
              ((req.socket as { encrypted?: boolean } | undefined)?.encrypted ? "https" : "http"),
          );
          const requestHeaders = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (value === undefined) continue;
            if (Array.isArray(value)) {
              for (const v of value) requestHeaders.append(key, v);
            } else {
              requestHeaders.set(key, value);
            }
          }
          // Ensure Host is the public preview host so Better Auth's dynamic
          // baseURL / redirect_uri match the popup origin.
          if (!requestHeaders.has("host")) requestHeaders.set("host", host);

          const request = new Request(`${proto}://${host}${rawUrl}`, {
            method: "GET",
            headers: requestHeaders,
          });

          const mod = (await server.ssrLoadModule("/src/lib/auth/popup.server.ts")) as {
            handleAuthPopupRequest: (req: Request) => Promise<Response>;
          };
          const response = await mod.handleAuthPopupRequest(request);

          res.statusCode = response.status;
          // Preserve multiple Set-Cookie headers (OAuth state + session).
          const setCookies =
            typeof response.headers.getSetCookie === "function"
              ? response.headers.getSetCookie()
              : [];
          response.headers.forEach((value, key) => {
            if (key.toLowerCase() === "set-cookie") return;
            res.setHeader(key, value);
          });
          for (const cookie of setCookies) {
            res.appendHeader("set-cookie", cookie);
          }
          const body = Buffer.from(await response.arrayBuffer());
          res.end(body);
        } catch (err) {
          console.error("[app-builder] /auth/popup handler failed:", err);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader("content-type", "text/plain; charset=utf-8");
            res.end("auth popup failed");
          }
        }
      });
    },
  };
}

assertCommunityDeployment(process.env);

// `0.0.0.0:8080` is the live-preview contract — don't change host/port.
// The dev server starts once `src/router.tsx` and `src/routes/` exist — see
// AGENTS.md § "First scaffold".
export default defineConfig(({ command, isPreview }) => ({
  server: {
    host: "0.0.0.0",
    port: 8080,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 8081,
    strictPort: true,
  },
  resolve: { tsconfigPaths: true },
  define: {
    // A build that was given a database never falls back to the embedded one (src/lib/database-source.ts).
    __BUILT_WITH_DATABASE__: JSON.stringify(Boolean(process.env.DATABASE_URL?.trim())),
  },
  // ES-module workers can split: the TypeScript worker (tsc.worker.ts) loads each
  // standard-library file it needs as its own chunk instead of all of them inline.
  worker: { format: "es" as const },
  plugins: [
    {
      name: "aperture:community-deployment",
      // Vite resolves dotenv after the config module loads. Apply the same
      // boundary to all resolved keys, including legacy browser flags. Values
      // are not logged or retained; the runtime checks the server environment.
      configResolved(config) {
        assertCommunityDeployment({
          ...loadEnv(config.mode, config.envDir, ""),
          ...process.env,
          ...config.env,
        });
      },
    },
    pgliteBootstrapPlugin(),
    // Before tanstackStart so /auth/popup never falls through to the SPA.
    authPopupPlugin(),
    // Dev-only /__app-env, read by scripts/check-auth-invariant.mjs.
    appEnvPlugin(),
    // PWA head + ?install=1 tutorial page; runs before Start/Nitro.
    grokPwaPlugin(),
    // After going back to an older version, a tab from this one still reads its replies.
    olderServerPlugin(),
    tailwindcss(),
    // Every route is code-split, /app included: the editor is most of the
    // client code, and the landing page must not download it.
    tanstackStart({
      // The app stylesheet arrives inside the SSR HTML as a <style>, not as a
      // render-blocking <link>: first paint stops waiting on a second round trip.
      server: { build: { inlineCss: true } },
    }),
    ...(command === "build" || isPreview
      ? [
          nitro({
            preset: "vercel",
            ...portableNitroOptions(process.cwd(), command, isPreview, process.env),
            // Auto-registers server/middleware/* (the PWA install page +
            // manifest + head-tag middleware). Nitro v3 defaults serverDir to
            // false, so removing this silently unwires /?install=1 on deploys.
            serverDir: "./server",
            // The MCP server's check_change runs the TypeScript compiler. Bundled
            // into an ES module it crashes on load (it reads __filename), so it
            // ships as its own CommonJS package next to the function.
            traceDeps: ["typescript"],
            // Only this app and Grok may frame it. Other *.grok.me apps are
            // same-site (the session cookie rides along) but untrusted, and
            // could otherwise frame a signed-in editor and steer its clicks.
            // No X-Frame-Options: it cannot allow Grok's origins.
            // A Vercel route, not a routeRule: Nitro writes header routeRules
            // without `continue`, and a matched route without it ends routing,
            // so "/**" would never reach the server function.
            vercel: {
              // Vercel tells a function that the browser hung up only if the
              // function asks. Without it Stop clears the screen while the model
              // or the outside agent works on. The path must match the route file.
              functionRules: {
                "/api/agent": { supportsCancellation: true },
                "/api/private-chat": { supportsCancellation: true },
              },
              config: {
                version: 3,
                routes: [
                  {
                    src: "/(.*)",
                    headers: {
                      "Content-Security-Policy":
                        "frame-ancestors 'self' https://grok.com https://*.grok.com https://grok-sandbox.com https://*.grok-sandbox.com",
                      // A file is what its type says, never a script a browser finds in it.
                      "X-Content-Type-Options": "nosniff",
                      // Another site learns only this site's origin, never the page, which can name a pull request.
                      "Referrer-Policy": "strict-origin-when-cross-origin",
                      // The bots' chats listen while their microphone button is on. A frame of
                      // another site may not, and nothing here uses the camera or the location.
                      "Permissions-Policy": "camera=(), microphone=(self), geolocation=()",
                    },
                    continue: true,
                  },
                ],
              },
            },
          }),
        ]
      : []),
    viteReact(),
  ],
}));
