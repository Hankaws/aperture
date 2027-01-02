import { assertCommunityDeployment } from "../../scripts/community-deployment.mjs";

/** A runtime deployment can receive different environment variables from its
 * build. Close every dynamic page and API before invoking another handler. */
export default function communityDeploymentMiddleware(
  _event: unknown,
  next: () => unknown | Promise<unknown>,
): unknown {
  try {
    assertCommunityDeployment(process.env);
  } catch {
    return new Response("Community deployment unavailable.", {
      status: 503,
      headers: { "cache-control": "no-store" },
    });
  }
  return next();
}
