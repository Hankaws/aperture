/** Direct Google is opt-in and takes precedence for Google sign-in only when fully configured. */
export function directGoogle(get: (name: string) => string | undefined) {
  if (get("VITE_AUTH_ENABLED") !== "true") return undefined;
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
  return { clientId, clientSecret, prompt: "select_account" as const };
}
