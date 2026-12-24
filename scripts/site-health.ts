import type { SiteFacts } from "../src/lib/release-verify.ts";

/** The live site; APERTURE_SITE_URL checks another deployment instead. */
export const siteUrl = () =>
  (process.env.APERTURE_SITE_URL || "https://aperturesais.grok.me").replace(/\/$/, "");

/** The live site's /api/health, read the way a visitor's browser would; null when unreachable. */
export async function siteHealth(url: string): Promise<SiteFacts["health"]> {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(15_000) });
    return { status: res.status, body: (await res.json().catch(() => null)) as never };
  } catch {
    return null;
  }
}
