import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { polarCheckoutInput, polarPortalInput } from "@/lib/security/inputs";
import { overLimit } from "@/lib/security/rate-limit";
import type { PolarCheckoutResult, PolarPortalResult } from "./polar-checkout.server";

/**
 * Start a Polar checkout session for the signed-in user.
 * Fails closed unless hosted Polar billing is explicitly enabled.
 * Plan entitlements still change only when the Polar webhook confirms payment.
 */
export const startPolarCheckout = createServerFn({ method: "POST" })
  .validator(polarCheckoutInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<PolarCheckoutResult> => {
    const { initiatePolarCheckout } = await import("./polar-checkout.server");
    return initiatePolarCheckout(
      { ...data, userId: context.userId },
      {
        rateLimit: async (userId) => await overLimit("billing", userId),
        refresh: async (userId) =>
          (await import("./polar-refresh.server")).refreshFromPolar(userId),
      },
    );
  });

/** Ask Polar about the signed-in user's subscription, when its notice seems to be lost. */
export const refreshPolarSubscription = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ changed: boolean }> => {
    if (await overLimit("billing", context.userId)) return { changed: false };
    const { refreshFromPolar } = await import("./polar-refresh.server");
    return { changed: await refreshFromPolar(context.userId) };
  });

/**
 * Open the Polar customer portal for the signed-in user's own billing profile.
 * Fails closed unless Polar is configured and the account owns a verified Polar
 * customer record. It stays open while sales are off, so that a subscriber can
 * cancel.
 */
export const openPolarPortal = createServerFn({ method: "POST" })
  .validator(polarPortalInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<PolarPortalResult> => {
    const { requireSameBillingAccount, createPolarPortalSession } =
      await import("./polar-checkout.server");
    const owner = requireSameBillingAccount(context.userId, data.expectedUserId);
    if (!owner.ok) return owner;
    const busy = await overLimit("billing", context.userId);
    if (busy) return { ok: false, code: "rate_limited", error: busy };
    return createPolarPortalSession({ userId: owner.userId });
  });
