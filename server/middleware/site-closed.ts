/**
 * Closes the whole site while the switch in src/lib/site-closed.ts is on: answers every page, API
 * route and server function before any of them runs. Nitro registers this folder in the order of
 * its names (vite.config.ts, serverDir), so grok-pwa.ts comes first and adds Grok's head tags to
 * the closed page as well.
 */
import { version } from "../../package.json";
import { closedAnswer } from "../../src/lib/site-closed.ts";

interface RequestEvent {
  url: URL;
  req: { headers: Headers };
}

export default function siteClosedMiddleware(
  event: RequestEvent,
  next: () => unknown | Promise<unknown>,
): unknown {
  const accept = event.req.headers.get("accept");
  return closedAnswer({ path: event.url.pathname, accept, version }) ?? next();
}
