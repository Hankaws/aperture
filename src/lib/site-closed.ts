/**
 * The emergency switch. With `true` here, the next publish closes the whole site: nobody can sign
 * in, read or save anything until a version with `false` is live. It is for the case that people
 * see each other's work and going back to an older version does not help. Unpublishing the site is
 * no way to do that: the host may delete the database with it. When and how: docs/live-site.md.
 *
 * With "restore" the closed site also takes a copy that is put back: docs/backup.md.
 *
 * On a host with settings of its own, APERTURE_CLOSED=1 or =restore does the same without a new
 * build.
 */
export const SITE_CLOSED: boolean | "restore" = false;

/** False while the site is open; "restore" while it is closed and waits for a copy. */
export function siteClosed(): boolean | "restore" {
  const setting = process.env.APERTURE_CLOSED;
  if (SITE_CLOSED === "restore" || setting === "restore") return "restore";
  return SITE_CLOSED || setting === "1";
}

const TITLE = "Aperture is closed for a repair";

// 200 for a page, on purpose: hosts put an error page of their own in place of a 5xx, and then
// nobody would read this. The health report and everything else answer 503, so a check notices.
const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${TITLE}</title>
<style>
:root { color-scheme: light dark }
body { margin: 0; min-height: 100vh; display: grid; place-content: center; padding: 1.5rem; font: 1rem/1.6 system-ui, sans-serif }
main { max-width: 32rem }
h1 { font-size: 1.375rem; line-height: 1.3 }
</style>
</head>
<body>
<main>
<h1>${TITLE}</h1>
<p>Nobody can sign in, open or save a project right now. Work that was open stays in your browser and is saved once the site is back, so please don't clear your browser's data.</p>
<p>Try again in an hour.</p>
</main>
</body>
</html>
`;

/** What a closed site answers, whatever was asked; null while it is open. */
export function closedAnswer(
  asked: { path: string; accept: string | null; version: string },
  closed = siteClosed(),
): Response | null {
  if (!closed || (closed === "restore" && asked.path === "/api/restore")) return null;
  const headers = { "cache-control": "no-store", "retry-after": "3600" };
  if (asked.path === "/api/health")
    return Response.json(
      { ok: false, version: asked.version, problems: [`${TITLE}.`] },
      { status: 503, headers },
    );
  if (!asked.path.startsWith("/api/") && asked.accept?.includes("text/html"))
    return new Response(PAGE, {
      headers: { ...headers, "content-type": "text/html; charset=utf-8" },
    });
  return Response.json({ error: `${TITLE}.` }, { status: 503, headers });
}
