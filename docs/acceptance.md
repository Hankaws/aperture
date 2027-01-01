# Dedicated hosted acceptance

Use this separate test environment instead of modifying the existing `staging`
project, branch or database. It never sees production data or credentials.
The Acceptance workflow only runs after a push to `acceptance` and never
deploys a site. Everything below is owner-controlled setup; do not create or
advance the branch until the candidate checks have passed and the isolation
settings are verified.

## Before connecting Git

1. Keep the two new, empty PostgreSQL 18 test-only databases on separate Neon
   projects (app and journal), independent credentials. They must not be used
   by the old staging project. The existing staging workflow and its settings
   remain unchanged.
2. Use the dedicated hosting project `aperture-acceptance`. Turn on deployment
   protection for **all** deployments. Scope every database and secret
   exclusively to the candidate branch: use Production with `acceptance` as
   the production branch, or explicit branch-specific Preview configuration,
   never all Preview branches. Configure the new project's Git build
   restriction **before** connecting or pushing: only `acceptance` may build.
   Vercel ignored-build commands return 0 to skip, 1 to build. For the new
   project use `test "$VERCEL_GIT_COMMIT_REF" != acceptance`.
   Verify that the old project's database, journal and credentials are scoped
   only to its own staging branch. Leave the old settings intact; if the owner
   later chooses to exclude acceptance previews in that project too, preserve
   its existing branch allowlist. Verify settings in the hosting UI, not
   merely in Git.
3. A build without `DATABASE_URL` skips remote migrations, but do not rely on
   that as a deploy restriction: an unrelated preview may still build without
   a database. No old staging or production database URL
   may be in scope for the new branch. Use the same build commands as
   [staging](staging.md), including `npm run build`. After verifying the isolated
   community deployment, set `APERTURE_DEPLOYMENT_MODE=self-hosted`.
   Set `VITE_AUTH_ENABLED=true`,
   `APERTURE_MODEL=replay`, the stable protected acceptance HTTPS origin as
   `BETTER_AUTH_URL`, fresh random `BETTER_AUTH_SECRET`,
   `APERTURE_SECRETS_KEY` and `APERTURE_SCHEDULE_SECRET` (at least 32
   characters each), and the new app's direct database URL. Leave all payment,
   external model, and production settings unset. Create an automation bypass
   secret for this new project only. Never paste a credential into a chat,
   repository, issue or log.
4. Create the GitHub Actions environment `acceptance`, allow only the exact
   `acceptance` branch; require review if available. Use these environment
   variables and secrets, not repository-wide secrets:

   | Kind | Name | Value |
   | --- | --- | --- |
   | Variable | `APERTURE_ACCEPTANCE_URL` | stable protected acceptance HTTPS origin, no path |
   | Variable | `APERTURE_ACCEPTANCE_ID` | fresh lowercase random UUID, different from staging |
   | Variable | `APERTURE_ACCEPTANCE_LOAD` | leave unset unless separately approved |
   | Secret | `APERTURE_ACCEPTANCE_DATABASE_URL` | direct new app DB URL, `sslmode=verify-full` |
   | Secret | `APERTURE_ACCEPTANCE_BYPASS` | new project's automation bypass |
   | Secret | `APERTURE_ACCEPTANCE_SCHEDULE_SECRET` | same new project's schedule secret |

   Repository Actions variable `APERTURE_ACCEPTANCE_PG_MAJOR` defaults to 18;
   set 16 only for two new PG16 acceptance databases. Do not create this
   variable in the environment (the restore service is selected before
   environment variables are available). It does not affect staging's separate
   variable or its default of 16.

## First deployment and journal

Only after the project restrictions and variable scope have been verified,
create the branch from the exact green candidate SHA. The first deployment
migrates only the new app database. Provision the independent journal using
[the journal's role and binding instructions](deletion-journal.md), on the
new test-only PG18 journal rather than the production journal. Grant only
the described writer function permissions, use verified TLS, and verify
the primary is fresh (no historical deletion fences); bind the verified
journal UUID/head only then. Add the new journal's writer URL and UUID as
`APERTURE_DELETION_LEDGER_DATABASE_URL` and
`APERTURE_DELETION_LEDGER_ID` to the acceptance branch's hosting settings.
Redeploy the **same** candidate SHA with those settings, and only after the
new deployment is healthy rerun the Acceptance workflow for that SHA.
The initial run cannot pass until the journal is bound.

## Pass conditions

- The protected site serves the candidate's exact twelve-character commit
  prefix, with a real database, and denies unauthenticated health requests.
  A 401 or 403 is accepted; Vercel Authentication may instead return a 302
  to its HTTPS `vercel.com/sso-api` endpoint with the exact health URL and
  a single 64-hex-character nonce. The test validates this redirect without
  following it, and rejects all other redirects and publicly accessible health.
- PostgreSQL app source, disposable restore and dump/restore tools match
  the selected major. Full acceptance requires schedule and bypass secrets,
  a bound deletion journal, and a staging-marked database with no real users.
  The browser exercises the two fixture owners, scheduling and actual
  journaled deletion. A partial run cannot pass.
- The isolated backup/restore compares tables and catalog objects, and only
  writes the locally created empty restore database. Load testing is off by
  default. Run it only with approval for the hosting allowance.
- Preserve CI and acceptance evidence for the exact candidate commit. Do
  not publish to production before all required checks pass; production
  PostgreSQL engine upgrades require a separate migration/rollback plan.

## If deletion is refused

Do not weaken journal requirements or retry a possibly fenced account.
The browser test reports a fixed, non-sensitive refusal category. In the
acceptance deployment's server logs, look for `[account] deletion journal
preflight failed:` followed by configuration, primary-binding, connect or
probe and a fixed error category. Verify the journal connection URL has
exactly `sslmode=verify-full` (no additional parameters), separate host and
correct bound identity, and the writer has schema USAGE plus the two
required function EXECUTE grants. Keep verified TLS; never copy driver error
details or connection secrets into an issue. A later billing or purge
failure requires checking the durable claim, fence and journal before any
retry. Do not publish until the acceptance run passes.
