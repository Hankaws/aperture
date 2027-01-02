/**
 * Public distribution only. A private cloud assembly that changes its pinned
 * public commit must deliberately replace this module with its own hosted
 * deployment validator; it must never bypass this check with a runtime flag.
 */
const REFUSAL =
  "This community build cannot use commercial or unconfirmed deployment configuration. Use an independent community deployment or the private hosted build.";

// Match namespaces, not secret values. Keep even historical payment settings
// out of the public build; never print the key name or its contents on refusal.
const COMMERCIAL =
  /^(?:VITE_)?(?:POLAR|PADDLE|STRIPE|APERTURE_(?:POLAR|PADDLE|STRIPE|BILLING|PAID|SALES|CLOUD))_/i;

/** @param {string | undefined} raw */
function localDatabase(raw) {
  if (!raw?.trim()) return true;
  try {
    const url = new URL(raw);
    return (
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
      // A URI query can override the actual connection target.
      ![...url.searchParams.keys()].some((key) => /^(?:host(?:addr)?|service)$/i.test(key))
    );
  } catch {
    return false;
  }
}

/**
 * Refuse incompatible configuration at build, migration, and runtime. An
 * unset mode remains convenient for local dev/replay and empty Vercel preview
 * builds. Deployed replay is not a bypass: even a branch named staging or
 * acceptance needs an explicit independent community mode.
 * @param {Record<string, string | undefined>} env
 */
export function assertCommunityDeployment(env) {
  const mode = env.APERTURE_DEPLOYMENT_MODE;
  if (mode !== undefined && mode !== "" && mode !== "self-hosted") throw new Error(REFUSAL);
  if (Object.entries(env).some(([key, value]) => COMMERCIAL.test(key) && Boolean(value?.trim())))
    throw new Error(REFUSAL);

  const grok = Boolean(env.GROK_PROJECT_ID?.trim());
  const deployed = grok || env.VERCEL_ENV === "production" || !localDatabase(env.DATABASE_URL);
  if (deployed && mode !== "self-hosted") throw new Error(REFUSAL);
}
