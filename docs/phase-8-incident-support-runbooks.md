# Incident and support runbooks (Phase 8.3)

For whoever looks after [aperturesais.grok.me](https://aperturesais.grok.me), and for whoever
answers people who write in. It builds on [live-site.md](live-site.md), which stays the page for
repairing the live site, and on [backup.md](backup.md). Nothing here changes the site, turns on
monitoring, or sends anything anywhere.

## What watches the site today

| What | Sees | How fast | Where it goes |
| --- | --- | --- | --- |
| [\`/api/health\`](../src/routes/api/health.ts) | Database reachable, migrations run, saved projects open with the key, version, how full the database is, and the day of the last nightly copy where copies are made. 200 when well, 503 when not. | When asked | Whoever asks |
| "Site watch" ([\`site-watch.yml\`](../.github/workflows/site-watch.yml), [\`scripts/site-watch.ts\`](../scripts/site-watch.ts)) | Site gone, not healthy, empty new database, database 80% full, missing files, last copy more than three days old. Three tries in a row. | Asks every half hour; GitHub can start it hours late | Issue "The live site has a problem" |
| "Release check" ([\`release-verify.yml\`](../.github/workflows/release-verify.yml)) | Version against the newest release, and the two actions built from Aperture | Once a day, often late | A red run |
| Backup workflow in the private repository ([backup.md](backup.md)) | A nightly copy that failed | When the run ends | GitHub mails the owner of a failed run |
| Deletion journal check ([\`scripts/check-deletion-journal.mjs\`](../scripts/check-deletion-journal.mjs)) | Only on a host with an independent journal, which Grok's hosting is not ([deletion-journal.md](deletion-journal.md)) | When run | Exit 1 or 2 ([deletion-recovery-operations.md](deletion-recovery-operations.md)) |

None of these sees signing in, one model, or one person's project fail. Those come from people.

**New in this slice:** [\`src/lib/ops/health-alerts.ts\`](../src/lib/ops/health-alerts.ts) judges one
health answer, with what a monitor counted around it, and gives each finding a severity and the
section below to follow. [\`scripts/health-probe.ts\`](../scripts/health-probe.ts) runs it on a file,
on stdin, or on one request to \`--url\`, and exits 1 when it pages. It changes nothing on the site,
and \`/api/health\` keeps its known fields.

\`\`\`
node --experimental-strip-types scripts/health-probe.ts --fixture answer.json --json
curl -s https://aperturesais.grok.me/api/health | node --experimental-strip-types scripts/health-probe.ts --stdin --status 200
\`\`\`

Options: \`--fail-on warn\` also exits 1 on a warning; \`--maintenance repair|restore\` says a close
was planned; \`--expected-since\` is the \`since\` written down for this site; \`--expected-version\`
is the version that should be live; \`--response-ms\`, \`--error-rate\` and \`--availability\` pass on
what a monitor measured. Exit 2 means the arguments or the input could not be read.

## Severity levels and triage

| Severity | Means | What to do |
| --- | --- | --- |
| \`page\` | People cannot use the site, can lose work, or the copies are too old to meet the recovery point after one missed night. | Look now, following the section the alert names. |
| \`warn\` | Something is off, or planned, and nobody is locked out yet. | Look within the day. |
| \`ok\` | Nothing crossed a threshold. | Nothing. |

The probe exits 1 on \`page\` by default. A monitor that should also wake somebody on \`warn\` uses
\`--fail-on warn\`.

Proposed thresholds, **not approved by the owner**:

| Signal | \`warn\` | \`page\` |
| --- | --- | --- |
| \`database.ms\` in the health answer | 1,000 ms | 5,000 ms (the route gives up on the database after 5 seconds) |
| Time for the whole request, as the probe measured it | 3,000 ms | 10,000 ms |
| Share of requests answered with 5xx | 1% | 5% |
| Share of probes that were healthy | 99.5% | 99% |
| Age of the last nightly copy, counted from 00:00 UTC of its day | more than 30 h (the proposed RPO of [Phase 8.2](phase-8-recovery-rpo-rto.md)) | more than 72 h (when "Site watch" opens its issue) |

Triage, in order:

1. Run the probe on the health answer, or open \`/api/health\`. Note the time.
2. Was something published just before? Then start at [It broke after publishing](live-site.md#it-broke-after-publishing).
3. Can people lose work, or see somebody else's? Then go to [Work or accounts are at risk](live-site.md#work-or-accounts-are-at-risk) first.
4. Follow the section each alert names.

## Health endpoint degradation, database outage or elevated 5xx

| Alert | What it means | Go to |
| --- | --- | --- |
| \`unreachable\` | The site did not answer at all. | [The site is down](live-site.md#the-site-is-down) |
| \`no-health-report\` | Something answered, but not with a health report: a host error page, or a site not published whole. | [The site is down](live-site.md#the-site-is-down) |
| \`unhealthy\`, with "without its database" or "cannot be reached" | Nobody can sign in or save. | [The database is gone](live-site.md#the-database-is-gone) |
| \`unhealthy\`, with "migration has not run" | The new version is there, its database is the old one. | [It broke after publishing](live-site.md#it-broke-after-publishing) |
| \`unhealthy\`, with "Saved projects cannot be opened" | The site has another secret than the one things were saved with. | [Saved projects cannot be opened](live-site.md#saved-projects-cannot-be-opened) |
| \`database-in-memory\`, \`database-missing\` | The site says it is well but runs without the real database. | [The database is gone](live-site.md#the-database-is-gone) |
| \`database-changed\`, \`database-new\` | \`since\` is not the date written down, or is from the last three days. | [The database is gone](live-site.md#the-database-is-gone) |
| \`database-slow\`, \`database-very-slow\`, \`response-slow\`, \`response-very-slow\` | Answers come, but slowly. | Below |
| \`errors-high\`, \`errors-raised\`, \`availability-low\`, \`availability-reduced\` | A monitor counted failures that \`/api/health\` may not show. | Below |
| \`version-differs\` | The live version is not the one expected. | [It broke after publishing](live-site.md#it-broke-after-publishing) |
| \`closed-unexpected\` | The site says "Aperture is closed for a repair", and nobody said it was planned. | [Close the site](live-site.md#close-the-site) |
| \`closed-for-repair\`, \`maintenance-not-seen\` | A planned close, or a planned close that the site does not show. | [Close the site](live-site.md#close-the-site) |

**Slow answers.** A first request after the server slept can be slow while it reaches its
database; "Site watch" asks a good answer once more for that reason. Ask again. If it stays slow,
look at whether the database is in another region (\`APERTURE_DB_CONNECTIONS\`,
[staging.md](staging.md)) and whether a publish happened just before. Do not publish to "wake" it.

**Elevated 5xx with a healthy \`/api/health\`.** The health page checks the database, not every
route. Ask what fails: signing in, saving, a model, background jobs. Then go to
[Only one thing is broken](live-site.md#only-one-thing-is-broken). Server lines in the host's log
begin with a word in brackets, such as \`[db]\`, \`[health]\`, \`[auth]\` or \`[secrets]\`. Where that
log is, and how far back it goes, is not known yet ([live-site.md](live-site.md#not-known-yet)).

## Missed or failed nightly backup and the restore lock

Copies are made only once [the setup](backup.md#set-it-up) is done. A site that makes none has no
\`copies\` in its health answer, and the probe says nothing about copies then.

| Alert | What it means |
| --- | --- |
| \`backup-late\` | The last copy is older than the proposed recovery point of 30 hours. One night may have failed or started late. |
| \`backup-stale\` | The last copy is more than three days old. |
| \`backup-never\` | Copies are set up, and none was made in the last year. |
| \`backup-date-unreadable\`, \`backup-date-future\` | The day of the last copy is not a date that can be trusted. |
| \`closed-for-restore\` | The site is closed, and the operator said it is closed to put a copy back. |

1. In the private repository that keeps the copies, open **Actions → Backup** and read the last
   runs. A red run says why. A red run that kept its copy says what is wrong with it: download the
   older copies before their time is over ([backup.md](backup.md#good-to-know)).
2. If no run happened, GitHub may have started it late, or scheduled runs may be off.
3. Run **Backup → Run workflow** by hand if the owner wants a copy now. That is the owner's call.
4. Once a month, open the newest copy as [Every month](backup.md#every-month) says.

**The restore lock.** \`/api/restore\` answers 404 unless the site is closed for a restore, by
\`SITE_CLOSED = "restore"\` in [\`src/lib/site-closed.ts\`](../src/lib/site-closed.ts) or
\`APERTURE_CLOSED=restore\` where the host has settings. \`/api/health\` says the same "closed for a
repair" for both kinds of close, so the probe cannot tell them apart: pass \`--maintenance restore\`
while a copy is being put back. After a restore, check that the site is open again and
\`/api/health\` says \`"ok": true\` ([Put a copy back](backup.md#put-a-copy-back)). On a host with a
deletion journal, follow the [recovery runbook](disaster-recovery.md) instead.

## Account deletion failure or a deletion fence incident

An account that asks to be deleted is fenced first: it is denied authenticated reads and writes,
its jobs stop and its schedules are switched off, and only then is it purged. A failure in between
leaves a fenced account with its claim still there.

- **On Grok's hosting** there is no independent journal
  ([deletion-journal.md](deletion-journal.md#groks-hosting-has-no-journal)). The deletion runs in
  the primary database alone. If the database is later put back from an older nightly copy, an
  account deleted after that copy comes back and has to be deleted once more
  ([backup.md](backup.md#put-a-copy-back)).
- **On a host with a journal**, a deletion is refused before anything is cancelled when the
  journal cannot be reached. An unfinished claim is reconciled as
  [deletion-journal.md](deletion-journal.md#protocol-and-failure-behavior) says, and looked at
  read-only with \`scripts/check-deletion-journal.mjs\`.

Rules for either:

1. Never clear a claim or a fence, and never lower a checkpoint, to make a retry succeed.
2. Do not tell the person the deletion is done until it is.
3. If a deleted account can sign in again, or its projects can be opened, treat it as
   [Work or accounts are at risk](live-site.md#work-or-accounts-are-at-risk).
4. Write down times, the version, and what the person saw. Not their e-mail address in a public
   issue.

## Sign-in, OAuth, provider key or webhook outage

- **Signing in.** Sign-in goes through Google or X, by way of Grok's own sign-in. If both fail and
  \`/api/health\` is well, it is most likely on Grok's side
  ([Only one thing is broken](live-site.md#only-one-thing-is-broken)). On a host of one's own,
  \`APERTURE_GOOGLE_CLIENT_ID\` and \`APERTURE_GOOGLE_CLIENT_SECRET\` are that host's settings.
- **GitHub connect.** If connecting GitHub fails for everybody, check GitHub's status. A person
  who disconnected GitHub can connect again.
- **One model provider.** People bring their own keys. Ask which provider, look at its status
  page, and suggest another model in Settings meanwhile.
- **Saved keys cannot be opened.** If \`/api/health\` says saved projects cannot be opened, the
  site's secret changed: [Saved projects cannot be opened](live-site.md#saved-projects-cannot-be-opened).
- **Billing webhooks.** \`/api/billing/webhook\` is the legacy Paddle webhook. It answers 503
  "Billing is not configured" unless every Paddle setting is present, which is the intended state:
  legacy Paddle stays inactive, and live commercial sales stay off. A 503 there is not an incident
  while that is so. The Phase 7 Polar work is still in draft and not on \`main\`.
- **Scheduled jobs.** \`/api/schedules\` answers 503 when \`APERTURE_SCHEDULE_SECRET\` is not set or
  is shorter than 32 characters, and 401 to a wrong secret. Grok's hosting takes no settings of
  ours, so schedules there are not started by that route.

## Support triage checklist

Ask for, and write down:

- The time, with the time zone, and how long it has lasted.
- The page or address, the browser and the device.
- The words on the screen, or a screenshot with keys and private files hidden.
- The version, which \`/api/health\` names.
- Which model provider, if a model is involved.

Never ask for:

- A model key, a password, a token, a session cookie or a backup key.
- A copy of a private project, unless the person offers a small part of it.

"Report a problem" in the app opens a public issue with the version, the page, the browser and
what the screen said, with keys hidden. Remind people that everybody can read a public issue.

**Security reports** go privately, as [SECURITY.md](../SECURITY.md) says: the repository's
**Security** tab, **Report a vulnerability**. Never discuss one in a public issue. If work or
accounts are at risk, follow [Work or accounts are at risk](live-site.md#work-or-accounts-are-at-risk).

Afterwards, write five lines: when it began, who noticed, what it was, what ended it, and what
would have shown it sooner ([live-site.md](live-site.md#afterwards)).

## What still needs the owner

- **A fast alarm.** Nothing here creates an outside monitoring account or sends alerts. To hear
  of an outage within minutes, the owner chooses and sets up an outside monitor on
  \`/api/health\`, as [live-site.md](live-site.md#how-you-hear-about-it) describes. A monitor that
  can run a command can run the probe; one that only checks the status code sees 200 or 503.
- **Approving the thresholds** above, and the proposed RPO and RTO of Phase 8.2.
- **Where alerts go**, and who answers them outside the owner's own hours.
- **Where the host's log is**, and how far back it goes.
