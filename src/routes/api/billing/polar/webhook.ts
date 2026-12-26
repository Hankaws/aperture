import { createFileRoute } from "@tanstack/react-router";

/**
 * Polar Standard Webhooks endpoint (Phase 7.2).
 * Fails closed unless APERTURE_BILLING_PROVIDER=polar and valid Polar settings
 * are present. Legacy Paddle at /api/billing/webhook stays untouched and inactive.
 */
export const Route = createFileRoute("/api/billing/polar/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handlePolarWebhookRequest } = await import("@/lib/billing/polar-webhook.server");
        return handlePolarWebhookRequest(request);
      },
    },
  },
});
