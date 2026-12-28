# Polar sandbox checks

These commands exercise the sandbox without changing Aperture accounts or enabling sales. Use a dedicated sandbox organization, synthetic users and a local shell with Node 24. Keep credentials out of source control, logs and shell history.

## Checkout

Supply `POLAR_ENVIRONMENT=sandbox`, `POLAR_ACCESS_TOKEN`, `POLAR_PRODUCT_PRO`, `POLAR_PRODUCT_TEAM` through the environment. Leave both discount IDs unset. Run `node scripts/check-polar-sandbox.mjs`.

This creates two unpaid sessions and reads them back. List prices are 1200 USD cents for Pro and 5800 for two Team seats at 2900 each. The script reports the net amount before tax. When tax is included, the net amount can be lower. For example, a 5800-cent Team total with 1160 cents of included tax reports 4640 cents net. When tax is added separately, the net amount must equal the list price. The checks require a monthly USD product and reject discounts, trials and annual billing. Configure Team for seat-based billing. Both the initial seat count and minimum must be two. The checks do not submit payment.

## Subscription access

Use an existing sandbox subscription with a fresh Standard Webhooks delivery. The unpaid checkout probe alone does not create a subscription. Add `POLAR_WEBHOOK_SECRET`, `POLAR_TEST_USER`, `POLAR_TEST_CUSTOMER`, `POLAR_TEST_SUBSCRIPTION`, `POLAR_TEST_CHECKOUT` and `POLAR_TEST_PLAN` (pro or team). Take expected IDs from independent account records.

Pipe JSON to `node scripts/check-polar-event.mjs`. Supply an object with `headers` containing the webhook ID, timestamp and signature headers, and `body` containing the unmodified request body as a string. An array of up to 20 objects is also accepted. Use deliveries less than five minutes old. The script verifies each signature and checks the expected account. It skips the subscription lookup for a matching recorded delivery. Older receipts without a subscription still need a provider lookup. The script reads current provider state for new deliveries, prints the simulated plan, then creates a sandbox portal session and discards its URL. Pass `--deliveries-only` to skip the portal check when testing duplicate handling during an outage. New deliveries still require a subscription lookup.

By default, state disappears on exit. Set `POLAR_PREVIEW_PERSIST=1` to keep delivery IDs, sandbox account identifiers, dates and plan status under `~/.aperture-polar-sandbox/data`. Restrict access to your user. Use one organization per directory. A second process will fail while the first holds the `running` directory. After a crash, verify the process has stopped before removing that empty directory. Remove the dedicated sandbox directory after testing if the records are no longer needed.

Submit a fresh signed delivery twice. Expect applied then duplicate. A failed database write rolls back its receipt. A portal failure after a committed write leaves that receipt intact. The simulation does not support switching an account to a different subscription.

## Offline checks

Run `node --test src/lib/billing/polar.server.test.ts`. These tests use simulated provider responses and a local database. They require no credentials.
