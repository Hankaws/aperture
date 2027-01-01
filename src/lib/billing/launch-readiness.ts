/**
 * Phase 7.5: read-only owner launch readiness check.
 *
 * Reports which deployment and Polar settings are present before the owner
 * decides to enable live commercial sales. It never contacts Polar, never
 * changes configuration, and never returns a secret value: each secret is
 * reported only as set or missing.
 */
import { paidPlansForSale } from "./plans.ts";
import { polarBillingConfig } from "./polar-config.ts";
import { activeBillingProvider, commercialSalesEnabled, deploymentMode } from "./entitlements.ts";

export type ReadinessItem = {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
};

export type LaunchReadiness = {
  /** Every technical precondition for live sales is present. Owner decisions are separate. */
  technicallyReady: boolean;
  salesEnabled: boolean;
  polarEnvironment: "sandbox" | "production" | null;
  items: ReadinessItem[];
  /** Decisions only the owner can make; never inferred from configuration. */
  ownerDecisions: string[];
};

const present = (value: string | undefined) => Boolean(value?.trim());

export function ownerLaunchReadiness(
  env: Record<string, string | undefined> = process.env,
  forSale: boolean = paidPlansForSale,
): LaunchReadiness {
  const deployment = deploymentMode(env);
  const config = polarBillingConfig(env);
  const provider = activeBillingProvider(env);
  const billingEnabled = env.APERTURE_BILLING_ENABLED?.trim() === "1";
  const liveApproved = env.APERTURE_POLAR_LIVE_APPROVED?.trim() === "1";
  const siteUrl = env.APERTURE_SITE_URL?.trim() || env.BETTER_AUTH_URL?.trim() || "";
  const httpsSite = /^https:\/\//i.test(siteUrl);

  const items: ReadinessItem[] = [
    {
      id: "sign_in",
      label: "Account sign-in enabled",
      ok: env.VITE_AUTH_ENABLED?.trim() !== "false",
      detail:
        env.VITE_AUTH_ENABLED?.trim() === "false"
          ? "VITE_AUTH_ENABLED is off: no account-bound checkout."
          : "Account sign-in is enabled.",
    },
    {
      id: "deployment_hosted",
      label: "Hosted deployment mode",
      ok: deployment === "hosted",
      detail: `APERTURE_DEPLOYMENT_MODE is ${deployment}.`,
    },
    {
      id: "provider_polar",
      label: "Polar selected as billing provider",
      ok: provider === "polar",
      detail:
        provider === "polar"
          ? "APERTURE_BILLING_PROVIDER selects Polar."
          : "APERTURE_BILLING_PROVIDER is not Polar, or the Polar configuration is incomplete.",
    },
    {
      id: "polar_access_token",
      label: "Polar access token",
      ok: present(env.POLAR_ACCESS_TOKEN),
      detail: present(env.POLAR_ACCESS_TOKEN) ? "Set." : "Missing.",
    },
    {
      id: "polar_webhook_secret",
      label: "Polar webhook secret",
      ok: present(env.POLAR_WEBHOOK_SECRET) && Boolean(config),
      detail: present(env.POLAR_WEBHOOK_SECRET)
        ? config
          ? "Set and readable."
          : "Set, but the Polar configuration is not valid."
        : "Missing.",
    },
    {
      id: "polar_products",
      label: "Polar Pro and Team products",
      ok: present(env.POLAR_PRODUCT_PRO) && present(env.POLAR_PRODUCT_TEAM),
      detail:
        present(env.POLAR_PRODUCT_PRO) && present(env.POLAR_PRODUCT_TEAM)
          ? "Both set."
          : "POLAR_PRODUCT_PRO and POLAR_PRODUCT_TEAM must both be set.",
    },
    {
      id: "site_url",
      label: "HTTPS site URL for return links",
      ok: httpsSite,
      detail: httpsSite ? "Set." : "APERTURE_SITE_URL or BETTER_AUTH_URL must be an HTTPS URL.",
    },
    {
      id: "billing_enabled",
      label: "Commercial billing opt-in",
      ok: billingEnabled,
      detail: billingEnabled ? "APERTURE_BILLING_ENABLED=1." : "APERTURE_BILLING_ENABLED is off.",
    },
    {
      id: "live_approved",
      label: "Live Polar sales approval",
      ok: config?.environment !== "production" || liveApproved,
      detail: liveApproved
        ? "APERTURE_POLAR_LIVE_APPROVED=1."
        : "APERTURE_POLAR_LIVE_APPROVED is off (required for Polar production).",
    },
    {
      id: "public_pricing",
      label: "Public pricing shows the paid plans",
      ok: forSale,
      detail: forSale
        ? "paidPlansForSale is on: Pro and Team show their list prices."
        : "paidPlansForSale is off: Pro and Team show as coming soon.",
    },
  ];

  return {
    technicallyReady: items.every((item) => item.ok),
    salesEnabled: commercialSalesEnabled(env, forSale),
    polarEnvironment: config?.environment ?? null,
    items,
    ownerDecisions: [
      "Final Pro and Team monthly/yearly prices, Team seat minimum, and founding discounts.",
      "A Polar sandbox end-to-end run: checkout, webhook, portal, cancellation.",
      "Tax/VAT handling, terms of service, and refund policy wording.",
      "Rollback and kill switch: turning APERTURE_BILLING_ENABLED off stops new sales.",
      "MIT open-source capabilities stay ungated on every plan.",
    ],
  };
}
