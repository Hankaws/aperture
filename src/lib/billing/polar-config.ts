/**
 * Polar billing settings. Pure and free of Node crypto, so a page can ask
 * whether checkout is open without loading the webhook signer.
 */
import { z } from "zod";
import type { PaidPlan } from "./subscription.ts";

export type PolarEnvironment = "sandbox" | "production";

export type PolarBillingConfig = {
  environment: PolarEnvironment;
  accessToken: string;
  webhookSecret: string;
  products: Record<PaidPlan, string>;
  discounts: Partial<Record<PaidPlan, string>>;
};

const polarIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]+$/);

const polarSecretSchema = z
  .string()
  .trim()
  .regex(/^whsec_([A-Za-z0-9+/]+={0,2})$/);

const polarEnvSchema = z.object({
  POLAR_ENVIRONMENT: z.enum(["sandbox", "production"]),
  POLAR_ACCESS_TOKEN: z.string().trim().min(1),
  POLAR_WEBHOOK_SECRET: polarSecretSchema,
  POLAR_PRODUCT_PRO: polarIdSchema,
  POLAR_PRODUCT_TEAM: polarIdSchema,
  POLAR_DISCOUNT_PRO: polarIdSchema.optional(),
  POLAR_DISCOUNT_TEAM: polarIdSchema.optional(),
});

/** The raw webhook key, or null when the secret is missing or too short. */
export function decodeWebhookSecret(secret: string | undefined): Uint8Array | null {
  const match = secret?.trim().match(/^whsec_([A-Za-z0-9+/]+={0,2})$/);
  if (!match?.[1]) return null;
  try {
    const bytes = Uint8Array.from(atob(match[1]), (char) => char.charCodeAt(0));
    return bytes.length >= 16 ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * Parse Polar billing settings from environment variables.
 * Fails closed (returns null) unless every required setting is present,
 * the Pro and Team products are distinct, and the webhook secret is valid.
 */
export function polarBillingConfig(
  env: Record<string, string | undefined>,
): PolarBillingConfig | null {
  const normalized: Record<string, string | undefined> = {
    POLAR_ENVIRONMENT: env.POLAR_ENVIRONMENT?.trim(),
    POLAR_ACCESS_TOKEN: env.POLAR_ACCESS_TOKEN?.trim(),
    POLAR_WEBHOOK_SECRET: env.POLAR_WEBHOOK_SECRET?.trim(),
    POLAR_PRODUCT_PRO: env.POLAR_PRODUCT_PRO?.trim(),
    POLAR_PRODUCT_TEAM: env.POLAR_PRODUCT_TEAM?.trim(),
    POLAR_DISCOUNT_PRO: env.POLAR_DISCOUNT_PRO?.trim() || undefined,
    POLAR_DISCOUNT_TEAM: env.POLAR_DISCOUNT_TEAM?.trim() || undefined,
  };
  const parsed = polarEnvSchema.safeParse(normalized);
  if (!parsed.success) return null;
  const cfg = parsed.data;
  if (cfg.POLAR_PRODUCT_PRO === cfg.POLAR_PRODUCT_TEAM) return null;
  if (
    cfg.POLAR_DISCOUNT_PRO &&
    cfg.POLAR_DISCOUNT_TEAM &&
    cfg.POLAR_DISCOUNT_PRO === cfg.POLAR_DISCOUNT_TEAM
  ) {
    return null;
  }
  if (!decodeWebhookSecret(cfg.POLAR_WEBHOOK_SECRET)) return null;
  const discounts: Partial<Record<PaidPlan, string>> = {};
  if (cfg.POLAR_DISCOUNT_PRO) discounts.pro = cfg.POLAR_DISCOUNT_PRO;
  if (cfg.POLAR_DISCOUNT_TEAM) discounts.team = cfg.POLAR_DISCOUNT_TEAM;
  return {
    environment: cfg.POLAR_ENVIRONMENT,
    accessToken: cfg.POLAR_ACCESS_TOKEN,
    webhookSecret: cfg.POLAR_WEBHOOK_SECRET,
    products: {
      pro: cfg.POLAR_PRODUCT_PRO,
      team: cfg.POLAR_PRODUCT_TEAM,
    },
    discounts,
  };
}

export function polarApiBase(environment: PolarEnvironment): string {
  return environment === "sandbox"
    ? "https://sandbox-api.polar.sh/v1/"
    : "https://api.polar.sh/v1/";
}

export function polarOrigin(environment: PolarEnvironment): string {
  return environment === "sandbox" ? "https://sandbox.polar.sh" : "https://polar.sh";
}

export function planForPolarProduct(
  config: PolarBillingConfig,
  productId: string,
): PaidPlan | null {
  if (productId === config.products.pro) return "pro";
  if (productId === config.products.team) return "team";
  return null;
}
