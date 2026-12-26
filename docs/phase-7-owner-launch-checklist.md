# Phase 7 — Owner launch checklist (before live Polar sales)

Public commercial sales stay **off by default**. Production Polar checkout only opens when all of these are set: `APERTURE_DEPLOYMENT_MODE=hosted`, `APERTURE_BILLING_PROVIDER=polar`, a complete and valid Polar configuration, `APERTURE_BILLING_ENABLED=1`, and, for Polar production, `APERTURE_POLAR_LIVE_APPROVED=1`. Nothing in Phase 7 sets these for you. Legacy Paddle stays inactive.

Work through every item below and record the decision before setting `APERTURE_POLAR_LIVE_APPROVED=1`.

## 1. Pricing and seats

- [ ] Confirm the final **Pro** monthly and yearly prices.
- [ ] Confirm the final **Team** monthly and yearly price **per seat**.
- [ ] Confirm the **Team seat minimum**. The code currently allows a minimum of 1 seat (`TEAM_ORG_MIN_SEATS` in `src/lib/billing/team-org.server.ts`) and at most 500 seats per org.
- [ ] Decide whether the founding prices (first 50 customers, locked for 12 months) stay enabled at launch, and set `POLAR_DISCOUNT_PRO` / `POLAR_DISCOUNT_TEAM` accordingly.
- [ ] Decide whether `paidPlansForSale` in `src/lib/billing/plans.ts` should be turned on so public pricing shows paid plans.

## 2. Polar sandbox end-to-end test

- [ ] Configure the Polar **sandbox** organization: `POLAR_ENVIRONMENT=sandbox`, `POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET`, `POLAR_PRODUCT_PRO`, `POLAR_PRODUCT_TEAM`.
- [ ] Run the offline and sandbox checks in [polar-sandbox.md](polar-sandbox.md).
- [ ] In the sandbox, complete a Pro checkout and a Team checkout, and confirm the webhook (`POST /api/billing/polar/webhook`) moves the account to the paid plan.
- [ ] Open the customer portal for the paying account and confirm another account cannot open it.
- [ ] Cancel in the sandbox and confirm the account falls back to Hobby at the end of the paid period, with nothing deleted.
- [ ] Replay a webhook delivery and confirm it is recognized as a duplicate.
- [ ] Create a Team org, add members up to the seat count, and confirm the pooled sandbox quota is 200 × seats.

## 3. Production configuration

- [ ] Confirm the production Polar organization credentials are stored only in the deployment's secret store, never in the repository.
- [ ] Confirm the production webhook endpoint points at `https://<your-domain>/api/billing/polar/webhook` and uses the production `POLAR_WEBHOOK_SECRET`.
- [ ] Confirm `APERTURE_SITE_URL` (or `BETTER_AUTH_URL`) is the deployment's HTTPS origin, so checkout return links are accepted.
- [ ] Run the read-only readiness check (`ownerLaunchReadiness` in `src/lib/billing/launch-readiness.ts`) against the production environment. It reports each setting as set or missing and never prints a secret.

## 4. Legal and tax wording

- [ ] Confirm tax/VAT handling (Polar as merchant of record, or otherwise) and the wording shown to customers.
- [ ] Confirm the terms of service and privacy policy wording for paid plans.
- [ ] Confirm the refund policy wording and who handles refund requests.

## 5. Rollback and kill switch

- [ ] Verify that setting `APERTURE_BILLING_ENABLED` off (or removing it) stops new checkouts and hides upgrade and portal entry points, while existing subscriptions keep working until they end.
- [ ] Verify that removing `APERTURE_POLAR_LIVE_APPROVED` closes production checkout.
- [ ] Confirm the database migration `0057_billing_org_members.sql` is additive, so the previous version keeps running on the new schema.
- [ ] Know how to roll the deployment back to the previous release (see [live-site.md](live-site.md)).

## 6. Open-source boundary

- [ ] Confirm MIT open-source capabilities stay free and ungated on every plan and deployment mode: Composer/Chat/Inline, BYOK keys and custom endpoints, local models, in-browser tests, self-run Agent Check and MCP `check_change`, one background job on the user's own key, project zip export, and basic verification/safety checks.
- [ ] Confirm self-hosted deployments are unchanged: entitlement gates and Team org management answer without touching the database unless `APERTURE_DEPLOYMENT_MODE=hosted`.

## 7. Go / no-go

- [ ] All items above are checked and recorded.
- [ ] Only then set `APERTURE_BILLING_ENABLED=1` and `APERTURE_POLAR_LIVE_APPROVED=1` on the hosted production deployment.
