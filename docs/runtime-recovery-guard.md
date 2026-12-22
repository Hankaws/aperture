# Runtime refusal of isolated recovery targets

Phase 5.13 adds defense in depth around the Phase 5.12
[isolated restore replay and verification](isolated-restore-replay.md). It
does not create a database, certify restoration, promote a replica, remove
a recovery marker, change privileges, or authorize traffic.

## Runtime contract

On a real configured application database, the runtime and deploy-time
migrator reject either of the following, without an environment override:

- a database name starting with `aperture_recovery_` (including the name
  requested in the connection URL and the actual name observed on the server),
- the database comment starting with `aperture-isolated-recovery`, including
  malformed variants of the marker. The canonical Phase 5.12 marker is
  `aperture-isolated-recovery:<uuid>`.

The URL check is only an early rejection. On each application SQL operation
the actual checked-out connection queries PostgreSQL's shared catalog
(`pg_database` and `shobj_description`); an unavailable catalog, malformed
response, timeout or unverified connection fails closed. The same connection
is used for the operation, not a separately routed probe. No cached allow
decision survives a warm connection. The operation is not dispatched on a
refusal, and a denied connection is discarded when released. The guard does
not need to read application tables or a role-specific migration to work.

The shared app SQL surface covers scoped database access, scheduler claims,
job/agent state and foreground and remote-worker polling. Better Auth uses
the guarded PostgreSQL/Kysely dialect for its separate pool, checking that
pool's actual connection at checkout and before statements. Transaction
rollback/savepoint cleanup is allowed on an already checked connection to
avoid leaving a failed transaction open; a denied connection is destroyed
rather than reused. Auth HTTP, popup, cached-session verification, agent
entry and scheduler HTTP paths also explicitly check real runtime access
before invoking work; recovery refusal is not treated as unauthorized
signed-out replay or a shared rate-limit outage. The auth/scheduler request
gate returns generic HTTP 503 when runtime access cannot be verified, without
revealing names, marker details, credentials or SQL errors. Public health
does not reuse cached success for a real database. Embedded PGlite preview
keeps the previous behavior.

The deploy-time migrator guards its actual connection before any schema/ledger
change and before ordinary migration statements and commit. It cannot be
used to automatically migrate a marked recovery target. For an older backup,
review and apply any required migrations using separately authorized,
isolated operator procedures before Phase 5.12 verification. The independent
journal connection and explicitly restricted replay, reconciliation and
encryption-audit tools are separate operator/protocol paths, not application
runtime bypasses.

The extra catalog checks cost round trips, and new connections/probes fail
closed on unavailability; measure request latency, pool use and health
polling load on representative staging before release.

A connection lost while in use fails the statement using it with the same 503
error and is discarded; the server process continues. Phase 5.16 rehearses that
with two running servers, and prints the guard's cost per query in CI.

Phase 5.14 adds what happens once access is allowed again: sessions, tokens and
approvals from before the recovery stay refused. See
[sessions and credentials after a recovery](credential-recovery.md), which also
covers a restore under an ordinary name, the case this guard cannot detect.

## Approved cutover is still external

**Always** name and mark a fresh restore per the isolated replay runbook,
keep network/HBA/CONNECT isolation, and keep old runtimes, cron, model,
billing, webhook and integration workers drained. This guard cannot detect a
restore made under an ordinary name with no marker, guarantee physical
independence, protect against an administrator removing both barriers, revoke
a provider action already accepted, or atomically synchronize a catalog
comment change with all in-flight SQL and external execution. A long-running
transaction may also have an earlier catalog snapshot. Do not use marker
changes as a live kill switch or a substitute for ingress isolation. Deploy
and drain pre-guard versions before relying on this defense.

After independent approval, exact journal verification and all cutover
prerequisites are recorded, the approved DBA/operations change must arrange
an ordinary runtime database name and non-recovery comment _while access is
still externally isolated_. There is no application flag or operator replay
command to clear these barriers. Keep the reviewed destination and checkpoint
identity recorded and freeze journal/source activity until cutover. Only a
separately authorized privilege, traffic, credential and deployment change can
allow runtime access. Do not clear a name/marker just to fix an unavailable
health response.

Staging acceptance should verify both real database marker and naming refusals,
warm pool rechecks, a denied checkout with no application SQL, auth cookie
cache and token paths, job/scheduler dispatch, migration refusal before DDL,
ordinary transactions/rollback and a healthy approved database. Validate
cached-session invalidation, external worker/provider revocation, missing
pre-append deletion authorizations, historical key recovery, RPO/RTO,
role/DDL integrity, two-owner isolation, and rollback separately. No live
recovery target, production deployment, provider or role change was made.
