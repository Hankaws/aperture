import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { polarCheckoutInput } from "@/lib/security/inputs";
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
    const busy = await overLimit("billing", context.userId);
    if (busy) return { ok: false, code: "rate_limited", error: busy };
    // Someone whose payment did not show here yet must not pay twice.
    const { refreshFromPolar } = await import("./polar-refresh.server");
    await refreshFromPolar(context.userId);
    const { createPolarCheckoutSession } = await import("./polar-checkout.server");
    return createPolarCheckoutSession({
      userId: context.userId,
      plan: data.plan,
      successUrl: data.successUrl,
      returnUrl: data.returnUrl,
    });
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
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<PolarPortalResult> => {
    const busy = await overLimit("billing", context.userId);
    if (busy) return { ok: false, code: "rate_limited", error: busy };
    const { createPolarPortalSession } = await import("./polar-checkout.server");
    return createPolarPortalSession({ userId: context.userId });
  });
