/** Which database this server uses. */
export type DbSource = "neon" | "pglite" | "missing";

/**
 * PostgreSQL when the host names one. Else the embedded PGLite, which lives in this server's memory:
 * right for the live preview, a local run or a trial. A site people save to must never land there.
 * It would look the same, with every migration run, say "Saved" and forget it all with the server.
 * A host can start such a site without the address by mistake: Grok's did in December 2026, though
 * the build had been given it. So a published site, and any build that was given one, is "missing"
 * its database instead, and answers as if the database could not be reached.
 */
export function databaseSource(site: {
  /** DATABASE_URL, empty counting as absent. */
  url: string | undefined;
  /** Grok's deployer names the project on every publish, and never in a preview. */
  published: boolean;
  /** The build had a DATABASE_URL (vite.config.ts). */
  builtWithDatabase: boolean;
}): DbSource {
  if (site.url) return "neon";
  return site.published || site.builtWithDatabase ? "missing" : "pglite";
}
