/** Direct Google registration is opt-in. Existing broker deployments keep their provider IDs. */
export function directGoogle(get: (name: string) => string | undefined, broker: boolean) {
  if (broker || get("VITE_AUTH_ENABLED") !== "true") return undefined;
  const clientId = get("APERTURE_GOOGLE_CLIENT_ID")?.trim();
  const clientSecret = get("APERTURE_GOOGLE_CLIENT_SECRET")?.trim();
  const origin = get("BETTER_AUTH_URL");
  const secret = get("BETTER_AUTH_SECRET")?.trim();
  if (!clientId || !clientSecret || !origin || !secret || secret.length < 32) return undefined;
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" || (origin !== url.origin && origin !== url.origin + "/"))
      return undefined;
  } catch {
    return undefined;
  }
  return { clientId, clientSecret };
}
