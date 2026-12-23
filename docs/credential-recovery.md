# Sessions and credentials after a database recovery

A restored database is older than the one it replaces. Whatever was revoked in
between is valid again in the copy: a session someone signed out, an agent token
someone deleted, a model key someone replaced. Phase 5.14 stops those from
regaining access. It does not contact any provider, choose a restore, or allow
traffic.

## What is refused, and by what

| Credential                                                         | After an isolated restore replay                               | After any other restore                                    |
| ------------------------------------------------------------------ | -------------------------------------------------------------- | ---------------------------------------------------------- |
| Browser and preview sessions                                       | Rows deleted, and anything issued before the replay is refused | Refused if issued before `APERTURE_CREDENTIALS_NOT_BEFORE` |
| Signed session cookies (five-minute cache)                         | Count only while the session's own row is live                 | The same                                                   |
| Agent tokens (`apt_…`)                                             | Rows deleted, earlier ones refused                             | Refused if made before the cutoff                          |
| Sandbox approvals                                                  | Rows deleted, earlier ones refused                             | Refused if given before the cutoff                         |
| Model, custom endpoint, GitHub, MCP and external agent credentials | Cleared; owners connect again                                  | **Not covered**                                            |
| Google and X tokens held for a linked sign-in                      | Cleared; the link itself stays                                 | **Not covered**                                            |
| Email passwords                                                    | Kept or revoked, as the operator decides                       | **Not covered**                                            |
| Agent runs in progress                                             | Stopped when the recovery mark changes                         | Not covered                                                |

The replay writes one row to `credential_recovery` (migration 0047): the UUID of
this recovery and the time it ran. The function `aperture_credential_current`
compares every session, token and approval with it, so putting an old row back
later, from a second import or a late writer, does not make it work. A database
that was never recovered has no row, and behaves as before. The embedded preview
database uses the same checks and never has one.

A signed cookie is not proof on its own, recovery or not. Every server function
checks the session's row, its owner, its expiry and the account deletion fence
in one query. `/api/auth/*` ignores the cached copy and looks the session up. So
a session revoked on one device stops on the next request, not up to five
minutes later.

## Running the replay

Follow [isolated restore replay](isolated-restore-replay.md). Two things changed:

- The plan reports `credentialsRevoked` and counts `storedCredentials`,
  `oauthTokens` and `passwordSignIns`. `database-quarantined` now also means that
  the first is true and the first two counts are zero. A database quarantined by
  an earlier version, or for another recovery UUID, reads `replay-required`.
- If the snapshot holds password sign-ins, `--apply` refuses until
  `APERTURE_RESTORE_PASSWORDS` is `keep` or `revoke`. The tool cannot tell a
  password changed since the snapshot from one that was not.
  - `keep`: a password changed after the snapshot goes back to the old one.
  - `revoke`: a person whose only way in is a password is locked out. There is no
    password reset, and a Google or X sign-in does not join an account whose
    email was never confirmed. Plan how to help them first.
  - Running `--apply` again with `revoke` tightens an earlier `keep`.

Clearing happens only in the isolated copy, in the same transaction as the rest
of the replay. The backup itself still holds every value, under its old keys.

## Restoring without the replay

A provider's point-in-time restore under the database's ordinary name carries no
mark, and nothing inside it can show that it is old. Prefer the isolated replay.
If one has happened, set `APERTURE_CREDENTIALS_NOT_BEFORE` to the time the restore
finished, in UTC (`2026-01-31T09:00:00Z`), **before** the app serves the restored
database, on every deployment that reaches it. Everyone signs in again and makes
new agent tokens.

- It can only raise the cutoff a replay stored, never lower it.
- A value that is not a UTC time, or is in the future, refuses all sessions and
  tokens with a 503 until it is fixed. The log names the variable.
- Leave it set. Removing it brings back any old row that is still there.
- It does not clear saved provider keys, linked sign-in tokens or passwords.

## Settings owners confirm again

An autonomy mode, permission or budget that an owner tightened after the snapshot
is loose again in the copy, and nothing in the database shows it. So Phase 5.15
(migration 0048) holds every project that existed before the cutoff, whether the
replay stored it or `APERTURE_CREDENTIALS_NOT_BEFORE` sets it:

- A held project runs as Manual, with scripts, external network, MCP and
  background jobs off. Schedules do not run, even if switched back on. The owner
  can still chat, plan and edit.
- The saved settings are not changed. **Settings → Agents** lists them, and the
  owner confirms each project. Only exactly what was shown can be confirmed: if a
  setting changed in between, the page asks again.
- The account default is confirmed on its own, or by saving a different one. Until then,
  projects that follow it run as Manual, new ones included.
- Projects and accounts made after the cutoff have nothing to confirm. A later
  recovery asks for everything again.

The replay reports `heldProjects`. There is no way to confirm for someone else, or
for everyone at once.

A held project still spends within its restored budget, because work its owner
starts by hand is not blocked. Runs on a model on the owner's own computer are
held by the page, not the server, as their other limits are.

## What this does not do

- **Providers.** Clearing a saved key does not revoke it at the provider. A key
  that was leaked must be revoked there, and so must anything a backup holds.
- **Identity changes.** A Google or X sign-in unlinked after the snapshot is
  linked again in the copy, and an email address changed since then goes back.
  Neither is recorded outside the database, so compare them with support records.
- **Usage counters.** What a project had spent today goes back to the snapshot, so
  a daily budget can be spent again for that part of the day.
- **Signing keys.** `BETTER_AUTH_SECRET`, `APERTURE_SCHEDULE_SECRET` and the
  webhook secret are not rotated. A new `BETTER_AUTH_SECRET` also changes the key
  of any value still stored in the `aperture.v1` format.
- **Work already admitted.** A request that passed its check finishes. A command
  already sent to a sandbox, model or external agent is not recalled.
- **Older deployments.** A version from before 5.14 does not make these checks.
  Drain it first, and do not roll back to it against a recovered database.
- **Clocks.** Better Auth stamps sessions with the app server's clock, and the
  replay uses the database's. A server running behind can have its first
  sign-ins refused until it passes the cutoff.
