# Phase 7 — Owner launch checklist (before live Polar sales)

Public commercial sales stay **off by default**. Production Polar checkout only opens when all of these are set: `APERTURE_DEPLOYMENT_MODE=hosted`, `APERTURE_BILLING_PROVIDER=polar`, a complete and valid Polar configuration, `APERTURE_BILLING_ENABLED=1`, and, for Polar production, `APERTURE_POLAR_LIVE_APPROVED=1`. Nothing in Phase 7 sets these for you. Legacy Paddle stays inactive.

Work through every item below and record the decision before setting `APERTURE_POLAR_LIVE_APPROVED=1`.

## 1. Pricing and seats

- [x] Pro costs $12 USD per month. No annual offer.
- [x] Team costs $29 USD per seat per month. No annual offer.
- [x] Team seat minimum is **2**. `TEAM_ORG_MIN_SEATS` is 2 and `TEAM_ORG_MAX_SEATS` stays 500. One person stays on Pro. A Team org is $29 per seat at list price ($58 for the minimum), with 200 sandbox runs per seat in one shared pool.
- [ ] In Polar, the Team product is priced by the seat with a minimum of 2, and buyers may change the seats themselves (Settings → Customer Portal → Allow seat management). The number of seats in a team follows what Polar says, so without seats on the product every Team subscription counts as two.
- [x] Use list prices only. Leave both Polar discount IDs unset and verify that neither product allows a trial or a coupon.
- [x] Decide whether `paidPlansForSale` in `src/lib/billing/plans.ts` should be turned on so public pricing shows paid plans. The owner opened sales on 26 December 2026. They were paused, and the flag is on again since 30 December 2026 (#818): Pro shows $12 a month and Team shows $29 per seat a month. With the flag off, both plans show as coming soon, and the server opens no checkout for money, whatever the host's settings say. Founding discounts stay off. A self-hosted copy still does not sell plans.

## 2. Polar sandbox end-to-end test

- [x] Configure the Polar **sandbox** organization: `POLAR_ENVIRONMENT=sandbox`, `POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET`, `POLAR_PRODUCT_PRO`, `POLAR_PRODUCT_TEAM`. Used for the checks below. The token and secret are not in the repository. The temporary webhook endpoint was deleted after the checks.
- [x] Run the offline and sandbox checks in [polar-sandbox.md](polar-sandbox.md). Pro checkout read back at 1200 cents and Team at 2900, with no trial and no coupon.
- [x] In the sandbox, complete a Pro checkout and a Team checkout, and confirm the webhook (`POST /api/billing/polar/webhook`) moves the account to the paid plan. Pro customer `70befc85-afbe-4bd2-948a-4fe39801c271`, Team customer `3c70ada1-2157-4cb4-b369-468e96e32da3`.
- [x] Open the customer portal for the paying account and confirm another account cannot open it. The Pro portal opened for its own customer and refused the Team customer.
- [x] Cancel in the sandbox and confirm the account falls back to Hobby at the end of the paid period, with nothing deleted. Pro `20c3337c-0b13-48e0-855d-ae4f4805fee9` stays active until 26 January 2027 15:29 UTC, then the plan is Hobby. Team was left active.
- [x] Replay a webhook delivery and confirm it is recognized as a duplicate. Both Pro and Team did.
- [x] A Team org of the minimum 2 seats shares one sandbox pool of 200 × seats (400). A third member is refused. Checked offline in `team-org.server.test.ts`. A signed-in org on the live site is still to be tried.
- [ ] Buy Team with 3 seats in the sandbox, then change them to 2 and to 4 on Polar's billing page. After each notice the team in Settings → Plan has as many seats as Polar says. Offline this is checked in `polar-webhook.server.test.ts`.

## 3. Production configuration

- [x] Confirm the production Polar organization credentials are stored only in the deployment's secret store, never in the repository. The owner saved them in the host's Secrets screen. A search of this repository finds `polar_oat_` and `whsec_` only in tests and in the redaction list, not as a live token.
- [x] Confirm the production webhook endpoint points at `https://aperturesais.grok.me/api/billing/polar/webhook` and uses the production `POLAR_WEBHOOK_SECRET`. An unsigned POST there on 26 December 2026 was refused with "Invalid signature", which only happens when a secret is loaded. A real paid delivery has not been seen, because no live card was charged.
- [x] Confirm `APERTURE_SITE_URL` (or `BETTER_AUTH_URL`) is the deployment's HTTPS origin, so checkout return links are accepted. It is in the secret store. A signed-in Get Pro opened `https://polar.sh/checkout/…`, so the origin was accepted. The value itself was not read.
- [ ] Run the read-only readiness check (`ownerLaunchReadiness` in `src/lib/billing/launch-readiness.ts`) against the production environment. It reports each setting as set or missing and never prints a secret. Not run inside the deployment: this workspace cannot see those secrets. Live behaviour shows the same flags are on, because checkout opened on `polar.sh` and the webhook is configured.

## 4. Legal and tax wording

- [x] Confirm tax/VAT handling (Polar as merchant of record, or otherwise) and the wording shown to customers. Terms section 8: Polar is the seller and handles payment and VAT. The public page shows Pro at $12 a month and Team at $29 per seat a month.
- [x] Confirm the terms of service and privacy policy wording for paid plans. Terms cover renewal, cancellation in Polar's portal, and the move back to Hobby. Privacy has a Payment section: Polar gets the email, plan, and payment details; Aperture does not get the card number.
- [x] Confirm the refund policy wording and who handles refund requests. A first payment can be refunded within 14 days, and Polar handles the request.

## 5. Rollback and kill switch

- [x] Verify that setting `APERTURE_BILLING_ENABLED` off (or removing it) stops new checkouts and hides the upgrade entry points, while existing subscriptions keep working until they end and Manage billing stays open, so that subscribers can cancel. `polar-checkout.server.test.ts` refuses a checkout without calling Polar when billing is off, and still opens the portal. A canceled subscription stays paid until `billing_cancel_at`, then becomes Hobby, in `effectivePlan`.
- [ ] Rehearse the updated checkout control in the intended protected deployment before release: signed out, signed in, unavailable status and disabled sales must not expose a static link or create a new checkout. Existing subscribers must still be able to cancel. The code-level checks are local and mocked; they are not a live commercial approval. Retire previous static Polar payment links and outstanding sessions at Polar separately when stopping sales; an app-level switch cannot recall those links or control the provider's own portal. No production setting changes are implied by this checklist.
- [x] Verify that removing `APERTURE_POLAR_LIVE_APPROVED` closes production checkout. `entitlements.test.ts` blocks Polar production unless that flag is `1`.
- [x] Confirm the database migration `0057_billing_org_members.sql` is additive, so the previous version keeps running on the new schema. It adds `billing_orgs.name` and `billing_org_members` and states that the released version neither reads nor writes them.
- [x] Know how to roll the deployment back to the previous release (see [live-site.md](live-site.md)). Publish the previous version again from this chat. Code goes back; the database does not. `v0.55.1` remains the published way back from `0.56.1`.

## 6. Open-source boundary

- [x] Confirm MIT open-source capabilities stay free and ungated on every plan and deployment mode: Composer/Chat/Inline, BYOK keys and custom endpoints, local models, in-browser tests, self-run Agent Check and MCP `check_change`, one background job on the user's own key, project zip export, and basic verification/safety checks. `entitlements.test.ts` allows every one of these on Hobby and on a lapsed paid plan.
- [x] Confirm self-hosted deployments are unchanged: entitlement gates and Team org management answer without touching the database unless `APERTURE_DEPLOYMENT_MODE=hosted`. A self-hosted Team org call returns `not_available` and does not touch the database.

## 7. Go / no-go

- [ ] Before publishing the version with `paidPlansForSale` on (#818): try everything the two plans name on the hosted site, the hosted check on a pull request (Settings → Plan → Check pull requests, with a small repository: one pull request that parses and one that does not) and a test run in the sandbox.
- [x] The owner approved live sales on 26 December 2026. Besides `paidPlansForSale`, checkout requires the hosted deployment to have `APERTURE_DEPLOYMENT_MODE=hosted`, `APERTURE_BILLING_PROVIDER=polar`, `APERTURE_BILLING_ENABLED=1`, and `APERTURE_POLAR_LIVE_APPROVED=1`.
