import { createFileRoute } from "@tanstack/react-router";

/**
 * Public GitHub star count for Hankaws/aperture, cached in memory so the footer badge
 * never hits GitHub on every page load and degrades cleanly when offline or rate-limited.
 */
const REPO_API = "https://api.github.com/repos/Hankaws/aperture";
const CACHE_MS = 15 * 60_000;
const FAIL_CACHE_MS = 60_000;
const TIMEOUT_MS = 3_000;

let cached: { at: number; stars: number | null; ok: boolean } | null = null;

async function fetchRepoStars(): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(REPO_API, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "aperture-site",
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { stargazers_count?: unknown };
    const n = data.stargazers_count;
    return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const Route = createFileRoute("/api/stars")({
  server: {
    handlers: {
      GET: async () => {
        const now = Date.now();
        const ttl = cached?.ok ? CACHE_MS : FAIL_CACHE_MS;
        if (!cached || now - cached.at >= ttl) {
          const stars = await fetchRepoStars();
          if (stars !== null) {
            cached = { at: now, stars, ok: true };
          } else {
            // Keep the last known good count if we had one; otherwise cache null briefly.
            cached = { at: now, stars: cached?.stars ?? null, ok: false };
          }
        }
        return Response.json(
          { stars: cached.stars },
          {
            headers: {
              "cache-control": cached.ok
                ? "public, max-age=300, s-maxage=900"
                : "public, max-age=60",
            },
          },
        );
      },
    },
  },
});
