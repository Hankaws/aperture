import type { SiteFacts } from "../src/lib/release-verify.ts";

/** The live site; APERTURE_SITE_URL checks another deployment instead. */
export const siteUrl = () =>
  (process.env.APERTURE_SITE_URL || "https://aperturesais.grok.me").replace(/\/$/, "");

const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(15_000) });

async function ask(url: string): Promise<SiteFacts["health"]> {
  try {
    const res = await get(`${url}/api/health`);
    return { status: res.status, body: (await res.json().catch(() => null)) as never };
  } catch {
    return null;
  }
}

/**
 * The live site's /api/health, read the way a visitor's browser would; null when unreachable. A
 * good answer is asked for once more: the first may count the time a sleeping server takes to
 * reach its database, and the second says what people wait.
 */
export async function siteHealth(url: string): Promise<SiteFacts["health"]> {
  const first = await ask(url);
  if (!first?.body?.ok) return first;
  const second = await ask(url);
  return second?.body?.ok ? second : first;
}

/**
 * What is missing of the page itself, in words; null when it is there. A site published without
 * its files is well at /api/health and stays blank in every browser.
 */
export async function pageProblem(url: string): Promise<string | null> {
  try {
    const page = await get(`${url}/`);
    const html = await page.text();
    if (page.status !== 200)
      return `The front page of the live site (${url}) answered ${page.status}.`;
    const script = /["'](\/assets\/[^"'\\]+\.js)["']/.exec(html)?.[1];
    // Nothing to follow: the host may show a page of its own to a program that asks.
    if (!script) return null;
    const file = await get(url + script);
    await file.body?.cancel();
    if (file.status === 200 && file.headers.get("content-type")?.includes("javascript"))
      return null;
    return `The live site (${url}) names a script it does not have: ${script} answered ${file.status}. Every page stays blank, so publish it again.`;
  } catch {
    return `The front page of the live site (${url}) did not load.`;
  }
}
