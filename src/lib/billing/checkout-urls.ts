/**
 * Public checkout URLs for Pro and Team. This is the single place to plug
 * in Polar.sh payment links when checkout opens. Polar will be the merchant
 * of record and will handle VAT.
 *
 * Leave a URL undefined (or its env var unset) and that plan's button stays
 * "Checkout opening soon". Set an https URL and the button becomes a link
 * to it. The pricing buttons do not open the older Paddle checkout.
 *
 * Env vars, both public (they only hold a checkout URL, never a secret):
 *   VITE_POLAR_CHECKOUT_PRO
 *   VITE_POLAR_CHECKOUT_TEAM
 */
export type PaidPlanId = "pro" | "team";

export type PlanCheckoutUrls = { pro: string | undefined; team: string | undefined };

function envString(value: unknown, fallbackName: string): string | undefined {
  if (typeof value === "string") return value;
  return process.env[fallbackName];
}

/** Accept a public https checkout URL; anything else is treated as unset. */
export function publicCheckoutUrl(value: string | undefined | null): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

function polarEnv(viteValue: () => unknown, fallbackName: string): string | undefined {
  // Vite requires a static `import.meta.env.VITE_…` access. Node's test
  // runner has no `import.meta.env`, so the read is guarded.
  try {
    return envString(viteValue(), fallbackName);
  } catch {
    return process.env[fallbackName];
  }
}

export const PLAN_CHECKOUT_URLS: PlanCheckoutUrls = {
  pro: publicCheckoutUrl(
    polarEnv(() => import.meta.env.VITE_POLAR_CHECKOUT_PRO, "VITE_POLAR_CHECKOUT_PRO"),
  ),
  team: publicCheckoutUrl(
    polarEnv(() => import.meta.env.VITE_POLAR_CHECKOUT_TEAM, "VITE_POLAR_CHECKOUT_TEAM"),
  ),
};

export type PlanCheckoutCta =
  { kind: "soon"; label: "Checkout opening soon" } | { kind: "link"; label: string; href: string };

/**
 * What the Pro or Team button does: a real checkout link when a URL is
 * configured, otherwise a disabled "Checkout opening soon".
 */
export function planCheckoutCta(
  plan: PaidPlanId,
  label: string,
  urls: PlanCheckoutUrls = PLAN_CHECKOUT_URLS,
): PlanCheckoutCta {
  const href = publicCheckoutUrl(urls[plan]);
  if (!href) return { kind: "soon", label: "Checkout opening soon" };
  return { kind: "link", label, href };
}
