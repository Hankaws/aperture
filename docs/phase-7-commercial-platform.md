# Phase 7 — Hybrid open-source and commercial platform (Polar)

Phase 7 builds the commercial hosted platform on top of Aperture's MIT open-source foundation using **Polar** as the billing provider (see [polar-sandbox.md](polar-sandbox.md)). Legacy Paddle code remains inactive and is not activated.

| Slice | What                                                                                           | State    |
| ----- | ---------------------------------------------------------------------------------------------- | -------- |
| 7.1   | Open-source/hosted boundary, server-side entitlements, and Polar webhook foundation            | Draft PR |
| 7.2   | Polar webhook route, idempotent delivery receipts, and account state transitions               | Draft PR |
| 7.3   | Polar checkout & customer portal server functions (sandbox-tested, gated off by default)       | Draft PR |
| 7.4   | Server-side entitlement enforcement across hosted PR checks, sandbox runs, and concurrent jobs | Draft PR |
| 7.5   | Team org seat management, billing usage view, and owner launch checklist                       | Draft PR |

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

## Phase 7.4 — Server-side entitlement enforcement at hosted boundaries

- **Hosted enforcement helper (`src/lib/billing/enforcement.server.ts`).** `checkHostedEntitlement`, `authorizeHostedPrCheck`, `authorizeSandboxRun`, and `authorizeBackgroundJobStart` answer "allowed" without any database lookup unless the deployment explicitly sets `APERTURE_DEPLOYMENT_MODE=hosted`, so self-hosted / open-source mode behaves exactly as before. In hosted mode they check the account deletion fence (`aperture_account_deleted` and `billing_operation_kind = 'delete'`), load the account's server-side entitlements (`entitlementsFor`, which now accepts the caller's database), and return typed, user-safe results: `{ ok: true, enforced }` or `{ ok: false, code, capability, status, error, requiredPlan? }` with codes `entitlement_required` (HTTP 403), `quota_exceeded` and `concurrency_limit_reached` (HTTP 429), `account_unavailable` (HTTP 403), and `entitlement_unavailable` (HTTP 503). Any lookup failure in hosted mode fails closed as `entitlement_unavailable`, and refusals never include provider, database, or billing internals.
- **Server Node sandbox runs (`src/lib/sandbox/run.server.ts`).** `runScript`, the one quota gate in front of the runner, checks `sandbox_runs` after the existing plan allowance and before any approval is spent or run counted. A refusal comes back as the agent's usual text and neither starts the runner nor counts a run.
- **Concurrent background jobs (`src/lib/jobs/api.ts`, `src/lib/jobs/scheduler.server.ts`).** `startJob` and `retryJob` check `concurrent_background_jobs` before queuing or requeuing, and scheduled runs do the same before `enqueueOccurrence`. The existing atomic slot insert still enforces the plan cap when starts race. Hobby and Pro keep their one background job; Team may run three at once. Pausing, resuming, and recovering jobs that already hold a slot are unchanged.
- **Hosted PR checks.** `authorizeHostedPrCheck` is the server-side gate for hosted Agent Check / Aperture Bot on pull requests (Pro or Team). Today Agent Check and Aperture Bot run in the repository's own GitHub Actions, MCP `check_change` runs for the person's own agent, and public pull request checks from a link are open to everyone; none of these is a hosted runner, so they stay ungated and do not call it. A future hosted PR-check runner must call `authorizeHostedPrCheck` before it starts work.

**Evidence:** `src/lib/billing/enforcement.server.test.ts` and `src/lib/billing/enforcement.pglite.test.ts` run offline (PGLite with all migrations, no credentials or network calls). They verify that self-hosted mode allows every gated capability without loading entitlements, that hosted Hobby is refused hosted PR checks and sandbox runs while keeping its one background job, that Pro and Team limits and the Team concurrency cap of three are enforced, that lapsed subscriptions fall back to Hobby, that deleting accounts are refused, that lookup failures fail closed without leaking the error, and that `runScript` refuses hosted Hobby before the runner starts.

## Phase 7.5 — Team org seat management, billing usage view, and owner launch checklist

- **Team org seat management (`migrations/0057_billing_org_members.sql`, `src/lib/billing/team-org.server.ts`).** Adds an optional `billing_orgs.name` and a `billing_org_members` table (owner, admin, member; one org per person). The migration is additive, so the released version keeps running on the new schema. A deleted account's seat is removed through the foreign key on `"user"`, and the account write fence refuses late inserts for deleted accounts. `getTeamOrg`, `createTeamOrg`, `addTeamOrgMember`, `removeTeamOrgMember`, `setTeamOrgMemberRole`, `setTeamOrgSeats`, and `leaveTeamOrg` answer `not_available` without touching the database unless `APERTURE_DEPLOYMENT_MODE=hosted`. They only ever act on the signed-in caller's own org (no call takes an org id), refuse anonymous visitors and deleted or deleting accounts, require an effective Team plan to create an org, add members, or raise seats, and let owners and admins manage members (only the owner changes roles or seats). Seats stay between 1 and 500 and never drop below the seats in use; members cannot exceed seats. Membership stays in step with `user_settings.billing_org_id`, which the pooled Team sandbox quota (200 per seat) already reads. Failures fail closed as `org_unavailable`.
- **Billing usage view (`src/lib/billing/usage.server.ts`, `src/components/site/billing-usage.tsx`).** `getBillingUsage` reads the same server-side entitlements as the hosted gates and returns the deployment mode, effective plan, sandbox runs against the monthly quota (pooled for Team orgs), and live background jobs against the concurrency cap. Settings → Plan shows it in a Usage panel. Upgrade and customer-portal buttons appear only when hosted Polar sales are explicitly enabled, and never for anonymous visitors. The view never includes Polar tokens, webhook secrets, customer or subscription ids, or provider payloads.
- **Rate-limited server functions (`src/lib/billing/team.api.ts`).** All eight new server functions sit behind `authMiddleware` and `overLimit("billing", context.userId)`.
- **Owner launch checklist ([phase-7-owner-launch-checklist.md](phase-7-owner-launch-checklist.md)).** Lists the owner's decisions and checks before `APERTURE_POLAR_LIVE_APPROVED=1`: pricing and seat minimums, a Polar sandbox end-to-end run, webhook secret and production configuration, tax/VAT, terms and refund wording, rollback and kill switch, and the open-source boundary. `ownerLaunchReadiness` (`src/lib/billing/launch-readiness.ts`) is a read-only, offline check that reports each setting as set or missing without contacting Polar or printing secrets.

**Evidence:** `src/lib/billing/team-org.server.test.ts` and `src/lib/billing/usage.server.test.ts` run offline against PGLite with all migrations (`0001`–`0057`). They cover org creation, seat limits and minimums, owner/admin authorization, cross-org isolation, deletion fences, deleted-member seat release, downgrade behavior, usage counts for self-hosted and hosted Hobby/Pro/Team, sales-flag gating, fail-closed errors, and zero secret leakage.

## Phase 7 status and handoff

Slices 7.1–7.5 are each in a stacked draft PR. Phase 7 code is complete for review; public sales remain off. Next is **Phase 8 — production readiness**, together with the owner decisions in the [owner launch checklist](phase-7-owner-launch-checklist.md) before any live Polar sales.

## Owner decisions needed before live launch

1. Confirm final Pro and Team monthly/yearly prices, seat minimums, and whether founding discounts remain enabled at launch.
2. Confirm Polar sandbox organization credentials (`POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET`, `POLAR_PRODUCT_PRO`, `POLAR_PRODUCT_TEAM`) for end-to-end sandbox webhook testing in Slice 7.2/7.3.
3. Confirm tax/VAT, refund, and terms-of-service wording before setting `APERTURE_POLAR_LIVE_APPROVED=1`.
