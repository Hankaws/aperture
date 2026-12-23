# Isolated restore replay and pre-cutover verification

This restricted tool is for an **already restored, isolated** destination, not
the live primary, an ordinary application role, or backup creation. It uses
the independent deletion journal's existing authorizations; it never creates a
new authorization, calls a payment provider, enables traffic, or changes
connection privileges. No actual recovery destination, secrets, network rules,
or production restore have been provisioned.

## Required before connecting

Follow the [disaster recovery gate](disaster-recovery.md) and
[independent deletion journal](deletion-journal.md). Independently authenticate
the backup, the expected journal UUID and its exact current sequence. Freeze
source writes, workers, webhooks and journal appends through reconciliation and
cutover; do not rely on observing the same head twice as a distributed lock.
Use an independently approved recovery instance on a different host/failure
domain from both source and journal. Never point app processes at it.

Have the database administrator provision a dedicated non-superuser recovery
login and destination database, named `aperture_recovery_` followed by 8–40
lowercase letters, digits or underscores. Use this role to restore the reviewed
application schema into the fresh destination (all public application tables
must be owned by this role, not subject to row-level security, and have every
expected migration). The role must not be a superuser, have CREATEROLE,
CREATEDB, REPLICATION or BYPASSRLS. Review role membership, table/schema
ownership, trusted functions and extensions, network/HBA and other ACLs.
A database owner alone does not prove application-table ownership.

Using separately approved administrative procedures:

- Revoke database CONNECT from PUBLIC and every other non-superuser login,
  including application access via inherited privileges. No other connections,
  even idle peers or administrative connections, may remain to this destination
  when inspecting/applying. Check isolation outside the database as well.
- Generate a fresh recovery UUID and explicitly stamp the destination's
  **database comment** as `aperture-isolated-recovery:<uuid>`. Record the
  exact recovery instance and marker in the private incident record. Never
  restore a marker blindly from a source environment.
- Keep the destination unreachable by app ingress, workers, provider webhooks,
  migration runners and any other writer/DDL. Superuser connection privileges
  cannot be blocked by a database ACL; enforce network and operational
  isolation outside PostgreSQL.
- Compare archived schema, constraints, trigger definitions, migration hashes,
  table inventory and representative data with the reviewed candidate. The
  tool checks the migration-name ledger, catalog ownership and visible rows,
  not the authenticity of the backup/DDL.
- Review authoritative identity, billing, provider revocation and worker/action
  records since the recovery point. Confirm that the independent journal
  authorizations are applicable and that missing pre-append deletions will be
  handled separately. A database restore does not undo external charges or
  actions, and can lose evidence that had not reached the independent journal.

The connection gate verifies the exact database name, session/current login,
fresh marker, database ownership, restricted role attributes, other
non-superuser login CONNECT privileges and other observed connections to the
database. It rejects even concurrent maintenance activity. It does not
certify physical independence, DNS aliases, future grants, superuser ports,
external provider state or that a previous worker has stopped.

## Read-only plan and report

From the reviewed repository checkout with dependencies installed, supply via
private environment/secret management (not command-line credentials):

| Variable | Purpose |
| --- | --- |
| `APERTURE_ISOLATED_RESTORE_DATABASE_URL` | Dedicated recovery role and named restored DB with TLS `sslmode=verify-full` |
| `APERTURE_ISOLATED_RESTORE_SOURCE_HOST` | Independently verified original source DNS host (not its credentials) |
| `APERTURE_ISOLATED_RESTORE_ID` | Fresh UUID in the restored database comment |
| `APERTURE_DELETION_LEDGER_READER_URL` | Distinct independent journal reader, TLS `sslmode=verify-full`; least privilege as described in journal runbook |
| `APERTURE_DELETION_LEDGER_ID` | Independently verified journal UUID |
| `APERTURE_RESTORE_EXACT_HEAD` | Independently authenticated **exact** latest journal head, not merely a minimum |

The three hosts must be distinct; verify physical isolation independently.
No `DATABASE_URL` or writer-journal fallback is accepted.

```sh
node --experimental-strip-types scripts/replay-isolated-restore.mjs
```

The plan uses a read-only session and coherent primary transaction. It verifies
the complete contiguous independent journal prefix and exact approved head,
the restored migration-name ledger/binding and public application ownership
inventory, all local fences and owned rows whose digest matches the journal.
It also checks active jobs, enabled schedules, sessions, verification rows,
sandbox approvals, agent tokens, saved credentials, OAuth tokens, password
sign-ins, held projects and unresolved billing claims. It re-reads the
journal prefix and checks isolation before returning. Only redacted aggregate
counts/status are output, not raw IDs, hashes, payment state, credentials or
SQL errors.

- `replay-required`: data-level reconciliation or artifact quarantine is needed.
- `blocked`: an unjournaled local fence, an ineligible identity, or a bounded
  replay limit prevents apply. Investigate; never remove a fence or lower the
  independently approved checkpoint.
- `database-quarantined`: exact journal fences present, no matching owned
  data, bound checkpoint advanced, and inventoried stale database artifacts
  removed / work stopped. **Not authorization to permit traffic.**
- Exit 0: a valid unblocked plan or verified database quarantine. Exit 1:
  blocking plan (or verification not quarantined). Exit 2: verification or
  replay incomplete. Keep isolation in place.

## Explicit apply on the isolated destination only

After independent review and approval of the exact plan and external isolation,
add `APERTURE_RESTORE_CONFIRM_ID` equal to the fresh marker and
`APERTURE_RESTORE_CONFIRM_HEAD` equal to the exact approved head:

```sh
node --experimental-strip-types scripts/replay-isolated-restore.mjs --apply --confirm-isolated-and-reviewed
```

The CLI first plans within a read-only transaction. It checks isolation again
within one read-committed transaction, locks every public application base
table with ACCESS EXCLUSIVE NOWAIT (refuses contention), then revalidates the
inventory before any mutation. For each restored owner already authorized in
the independent digest journal, the existing transactional purge removes its
data. It keeps every external digest, including those with no restored
identity, advances the correctly bound high-water mark, stops stale
queued/running/paused jobs (retaining audit events), disables schedules and
deletes old sessions/verification/sandbox approvals/agent tokens. Surviving
billing claims and budget reservations remain intact.

Since Phase 5.14 it also clears every saved model, GitHub, MCP and external agent
credential and every linked OAuth token, and records this recovery so that any
session, agent token or approval issued earlier is refused even if its row comes
back. Password sign-ins need `APERTURE_RESTORE_PASSWORDS` set to `keep` or
`revoke`. The linked sign-ins themselves stay and are **not** certified; nothing
is revoked at a provider. See
[sessions and credentials after a recovery](credential-recovery.md).

The command checks for remaining authorized owner scopes, missing/extra fences,
remaining active work, stale artifacts, checkpoint changes and isolation prior
to commit; failures roll back the transaction. It re-verifies in a new read-only
transaction after commit. A lost commit acknowledgment or a new authorization
after commit can cause an incomplete-verification result even if writes
committed; inspect state before deciding any retry. There is no auto-retry.
Repeated application to a verified, still isolated, unchanged checkpoint is
idempotent; the tool never issues journal writes or clears surviving claims.

To inspect the final database prerequisites without mutation:

```sh
node --experimental-strip-types scripts/replay-isolated-restore.mjs --verify
```

The verification exit code is 0 only if the database is quarantined, **not**
if work remains. Every JSON result explicitly refuses traffic authorization.

The replay is intentionally bounded (up to 200 public tables, one million
journal records/owner identities, and 10,000 matching restored owners).
Connections have bounded statements; table locks are non-waiting. Measure
time/resource use on representative isolated staging; an oversized restore
requires reviewed alternative tooling. No chunk commits or partial-success
flag. Database sequences may advance on rolled-back transactions, which is
normal and not a committed data mutation.

## Cutover remains a separate operator decision

Phase 5.13's [runtime recovery guard](runtime-recovery-guard.md) refuses
ordinary application and deploy migration access to a marked or reserved-name
recovery target. Keep both barriers and independent external isolation during
verification; there is no application bypass. Approved promotion remains a
separately controlled operations change.

Record the verified checkpoint and independent evidence. Keep journal writers
and source/destination traffic frozen until authorized cutover; if the journal
advances, reauthenticate the new exact head, review and reverify. Check
fresh/stale authenticated sessions and cache invalidation, revoked credentials,
billing/provider reconciliation including surviving held claims, remote
workers and side effects, scheduler state, storage key audit, two-owner
isolation, recovery timing/RPO/RTO and independent backup retention. Obtain
security/operations approval and verified rollback strategy. Do not treat
`database-quarantined` as production-ready: the tool does not set a cutover
flag, grant CONNECT, start a service, or restore traffic.
