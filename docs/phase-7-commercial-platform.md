# Phase 7 — Hybrid open-source and commercial platform (Polar)

Phase 7 builds the commercial hosted platform on top of Aperture's MIT open-source foundation using **Polar** as the billing provider (see [polar-sandbox.md](polar-sandbox.md)). Legacy Paddle code remains inactive and is not activated.

| Slice | What                                                                                           | State    |
| ----- | ---------------------------------------------------------------------------------------------- | -------- |
| 7.1   | Open-source/hosted boundary, server-side entitlements, and Polar webhook foundation            | Draft PR |
| 7.2   | Polar webhook route, idempotent delivery receipts, and account state transitions               | Draft PR |
| 7.3   | Polar checkout & customer portal server functions (sandbox-tested, gated off by default)       | Draft PR |
| 7.4   | Server-side entitlement enforcement across hosted PR checks, sandbox runs, and concurrent jobs | Planned  |
| 7.5   | Team org seat management, billing usage view, and owner launch checklist                       | Planned  |

## Non-negotiable boundary

- **MIT open-source capabilities stay free and ungated** on every plan and deployment mode: Composer/Chat/Inline, BYOK keys and custom endpoints, local models, in-browser tests, self-run Agent Check and MCP `check_change`, one background job on the user's own key, project zip export, and basic verification/safety checks.
- **Commercial capabilities are enforced server-side**, never merely hidden in the UI: hosted turns, hosted Tab, hosted PR Agent Check / Aperture Bot, server Node sandbox runs, multi-job concurrency, and team org billing.
- **Public sales stay off by default.** Production Polar checkout requires explicit hosted mode (`APERTURE_DEPLOYMENT_MODE=hosted`), Polar selection (`APERTURE_BILLING_PROVIDER=polar`), valid Polar credentials, `APERTURE_BILLING_ENABLED=1`, and `APERTURE_POLAR_LIVE_APPROVED=1`.

## Phase 7.1 — Boundary, entitlements, and Polar webhook foundation

- **Deployment and provider boundary (`src/lib/billing/entitlements.ts`).** Distinguishes `self-hosted` (default) from `hosted`, selects `polar` only when explicitly configured, keeps legacy Paddle inactive, and gates live commercial sales behind explicit opt-in flags.
- **Canonical server-side entitlements (`src/lib/billing/entitlements.ts`, `src/lib/billing/entitlements.server.ts`).** `resolveEntitlements` and `entitlementsFor(userId)` combine the account's effective plan (`effectivePlan`), monthly/daily usage counters, org-pooled sandbox quota (`loadSandboxQuota`), and active background jobs into typed capability decisions, with `assertCapability` / `requireEntitlement` failing closed (HTTP 403 for plan required, HTTP 429 for quota exceeded).
- **Polar configuration & Standard Webhooks normalization (`src/lib/billing/polar-webhook.ts`).** Validates Polar environment/product/webhook-secret settings, verifies Standard Webhooks HMAC-SHA256 signatures with a 5-minute replay window, normalizes `subscription.*` payloads into `SubscriptionChange`, rejects unknown products and anonymous/visitor accounts, and composes with `webhookAction` and `effectivePlan`.

**Know before you use it:**

- No live Polar webhook route or checkout endpoint is exposed yet; `/api/billing/webhook` remains on inactive legacy Paddle until Slice 7.2/7.3 replaces it cleanly.
- Existing `polarSandbox` offline and sandbox preview checks in [polar-sandbox.md](polar-sandbox.md) continue to work unchanged.
- Plan prices and founding-seat terms in `src/lib/billing/plans.ts` are not published for live sales until the owner confirms final pricing, VAT/tax handling, and terms.

**Evidence:** `src/lib/billing/entitlements.test.ts` and `src/lib/billing/polar-webhook.test.ts` verify open-source invariants, lapsed-subscription downgrades, quota exhaustion, provider fail-closed guards, Standard Webhooks signature verification, and subscription transition decisions offline without real credentials.

## Phase 7.2 — Polar webhook HTTP route and idempotent delivery receipts

- **HTTP endpoint (`POST /api/billing/polar/webhook`, `src/routes/api/billing/polar/webhook.ts`, `src/lib/billing/polar-webhook.server.ts`).** Fails closed (HTTP 503) unless `APERTURE_BILLING_PROVIDER=polar` and all Polar configuration values are valid, caps raw bodies at 1 MB, verifies Standard Webhooks HMAC-SHA256 signatures with a 5-minute replay window before JSON parsing, and leaves legacy Paddle (`/api/billing/webhook`) untouched and inactive.
- **Persistent idempotent delivery receipts (`migrations/0056_billing_webhook_deliveries.sql`).** Stores `(provider, delivery_id)` receipts with event metadata and outcome (no PII or `user_id`, so receipts survive account deletion and keep replays idempotent).
- **Atomic account state transitions (`withTransaction` in `src/lib/db.ts`).** Claims the delivery receipt, checks the account deletion fence (`aperture_account_deleted`), locks the `user_settings` row with `FOR UPDATE`, rejects anonymous/visitor IDs and unknown products, cancels duplicate live subscriptions or delayed live subscriptions for deleted accounts, and rolls back the receipt on any retryable 503 (in-progress deletion, lock contention, runtime DB recovery guard, or cancellation API failure).

**Evidence:** `src/lib/billing/polar-webhook.server.test.ts` runs offline against PGLite with all migrations applied (`0001`–`0056`), verifying fail-closed config guards, signature/replay rejection, duplicate delivery idempotency, rollback on retryable 503, stale out-of-order events, deletion fence enforcement, and duplicate live subscription cancellation without real credentials or network calls.

## Phase 7.3 — Polar checkout and customer portal server functions

- **Server-side checkout & portal helpers (`src/lib/billing/polar-checkout.server.ts`).** Fail closed unless hosted commercial sales are explicitly enabled (`APERTURE_DEPLOYMENT_MODE=hosted`, `APERTURE_BILLING_PROVIDER=polar`, valid Polar config, `APERTURE_BILLING_ENABLED=1`, and `APERTURE_POLAR_LIVE_APPROVED=1` for Polar production). Rejects anonymous/visitor IDs and deleted or deleting accounts (`aperture_account_deleted` / `billing_operation_kind = 'delete'`), blocks duplicate live checkouts for accounts with an existing non-canceled subscription, binds checkout `external_customer_id` and `metadata.aperture_user_id` strictly to the signed-in user, verifies customer portal ownership against the user's own `billing_customer_id`, validates optional return/success URLs against this deployment's HTTPS origin, enforces Polar sandbox vs. production API/hosted origins, and redacts upstream errors so Polar tokens never leak.
- **Rate-limited server functions (`src/lib/billing/polar.api.ts`, `src/lib/security/inputs.ts`).** Exposes `startPolarCheckout` and `openPolarPortal` behind `authMiddleware` and `overLimit("billing", context.userId)`, returning typed, user-safe responses while keeping legacy Paddle inactive and public sales off by default.

**Evidence:** `src/lib/billing/polar-checkout.server.test.ts` runs offline against PGLite with stubbed `fetch`, verifying fail-closed gates, anonymous/visitor and deleted-account rejection, duplicate active subscription blocking, cross-owner portal isolation, safe URL validation, Polar host enforcement, upstream error redaction, and happy-path sandbox checkout and portal creation without real credentials or network calls.

## Next slice — Phase 7.4

- Enforce server-side entitlements (`entitlementsFor` / `requireEntitlement`) across hosted PR checks, server Node sandbox runs, and concurrent background jobs while keeping every MIT open-source capability ungated.

## Owner decisions needed before live launch

1. Confirm final Pro and Team monthly/yearly prices, seat minimums, and whether founding discounts remain enabled at launch.
2. Confirm Polar sandbox organization credentials (`POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET`, `POLAR_PRODUCT_PRO`, `POLAR_PRODUCT_TEAM`) for end-to-end sandbox webhook testing in Slice 7.2/7.3.
3. Confirm tax/VAT, refund, and terms-of-service wording before setting `APERTURE_POLAR_LIVE_APPROVED=1`.
