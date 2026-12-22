# Disaster recovery release gate

Phase 5.9 rehearsed data loss and a restore twice on disposable databases. Phase 5.10 replaces its simulated ledger with a separate disposable journal database and the real claimed-deletion protocol; see [independent deletion journal](deletion-journal.md). It
does **not** configure production backups, authorize a restore, or prove that
any real backup can be recovered. Never point the fixture scripts at production.
Phase 5.12 extracts the replay and database quarantine logic into a guarded
[isolated restore operator tool](isolated-restore-replay.md); the disposable
fixtures exercise the same replay logic. No automated cutover is permitted.

## What the rehearsal verifies

- All ordered migrations and the migration ledger are present in the initial
  archive. Every public table's row count and deterministic row digest match
  after restoring into a different database, with the source removed.
- The archive uses a separate, synthetic, in-memory authenticated encryption
  key. A wrong key, altered archive, or truncated archive is rejected before
  use. The wrapper is a bounded test format, not a production backup product.
- Two independent owners with identical project names recover distinct files,
  keys, notes, policies, budgets and schedules. Both old and legacy encrypted
  values require the corresponding historical key material. Re-encrypting and
  creating a second archive permits a new independent restore authenticated by
  the current secrets key only. Old archives still need their historical keys.
- A snapshot already containing a deletion fence retains it. A snapshot taken
  **before** deletion reintroduces the older account until missing fences are
  reconciled. The fixture uses an independently retained test database with a digest-only
  authorization journal and verified checkpoint and replays it (including identities absent from the archive)
  twice. Deleted owners have no restored owned rows; their identities remain
  fenced against future writes.
- Stale running/queued/paused jobs are stopped, schedules disabled, and
  stored sessions, verification rows, sandbox approvals and agent tokens
  removed, along with saved provider keys and linked OAuth tokens. Anything
  issued before the recovery is refused even if its row returns
  ([details](credential-recovery.md)). Existing job event identity sequences continue correctly; budget
  reservations and unresolved billing claims are not automatically refunded or
  cleared.

Local test: `node --experimental-strip-types --test scripts/recovery-fixture.test.mjs`
(PGlite archive round-trip). Hosted test: the **encrypted backup and restore
(PostgreSQL 16)** CI job uses a separate service, generated databases and the
server's own version-matched custom-format `pg_dump`/`pg_restore` clients.
No production environment variables, external provider calls, or archive
uploads are needed. A hosted result is required; PGlite is not PostgreSQL
backup compatibility evidence.

## Production readiness checklist — not yet satisfied

| Gate | Evidence required |
| --- | --- |
| Backup and recovery targets | Approved frequency, retention, recovery point objective (RPO) and recovery time objective (RTO); successful timed rehearsal using representative volume and a separately provisioned staging database. |
| Independent encrypted copies | Authorized backups protected in transit and at rest with separately controlled archive keys, least-privilege restore access, inventory of recoverable snapshots and a tested ability to retrieve them after losing the primary database. No plaintext exports on shared disks or CI logs. |
| Key recovery and retirement | The applicable historical sign-in secret for v1 boxes, relevant secrets-key versions and archive key accessible through approved recovery controls. Current-only verification of the rotated database is not proof that historical archives no longer need old keys. Document retirement/expiration with backup retention. |
| Independent deletion ledger | Complete, durable, authenticated, independently retained fence digests through the target recovery horizon, including deletions after the database snapshot. Its completeness/checkpoint must be provable after primary loss. A log in the restored database alone cannot meet this gate. |
| Identity and access reconciliation | Deleted accounts remain denied across old sessions and browser caches. Invalidate or reconcile pre-recovery session/cookie cache and OAuth credentials, verification, agent tokens, provider and integration credentials; verify old revoked grants cannot be reused. |
| Jobs, integrations and billing | No workers/schedules/webhooks can operate on an unapproved recovery target. Resolve uncertain previous payments and external side effects using authoritative records, without automatic re-charging or replaying old jobs. Verify reservations, billing claims, and owner isolation. |
| Operational authorization | Security and operations approve the isolated recovery, rollback strategy, data reconciliation and cutover. Run all acceptance tests; record results and remaining risks before traffic is allowed. |

## Recovery sequence for authorized operators

1. Declare the incident and fence writes, scheduled work and external side
   effects. Keep the destination unreachable by normal app traffic and workers.
   Record the intended recovery point, application commit, database version,
   migration set, backup identity and independent ledger checkpoint. Do not
   overwrite the only surviving source.
2. Authenticate the approved encrypted backup and recover required key versions
   separately. Restore into an empty, isolated destination using compatible
   provider-supported tooling. Verify schema, migration ledger, owner scopes,
   data counts and representative integrity checks. Never skip an archive
   authentication failure.
3. Before any user access, reconcile independently confirmed completed deletion
   fences up to the recovery checkpoint, including those newer than the restore.
   Preserve hashes even when no matching owner row was backed up. Review
   orphans across all ownership-bearing tables, identity and rate counters.
   Reconcile post-snapshot deletions with authoritative billing outcomes;
   never use a database purge as a substitute for payment-provider settlement.
   Use the [restricted isolated restore replay and verification](isolated-restore-replay.md)
   only on an independently approved isolated destination with the exact verified
   checkpoint. If completeness of deletion records cannot be established, keep
   recovery quarantined and escalate.
4. Validate encryption coverage. Retain historical keys for old snapshots
   and use the existing authenticated storage audit on the isolated target
   under explicit operator authorization. If rotating, stop old writers,
   re-encrypt and re-audit under the current key before generating a new backup.
   Test restoration of that backup separately. Do not retire the keys needed
   by retained historical backups.
5. Prevent stale work execution: quarantine historical active jobs and
   schedules; preserve audit history and reservations. Invalidate restored
   authorization artifacts, saved credentials and stale session cookies; the
   replay does this, except at providers and for passwords the operator keeps
   ([what it covers](credential-recovery.md)). Plan any sign-in secret
   changes together with legacy-key recovery. Reconcile independently revoked
   credentials or require reauthorization/rotation. Keep ambiguous billing
   claims held until provider reconciliation; do not retry just because a
   local transaction record is missing in an older snapshot.
6. Verify fresh signed-in and rejected-stale-session journeys, two-owner
   isolation, allowed project access, deleted-owner denial, job quarantine,
   scheduler state, key audit, and payment state. Test rollback without exposing
   an older unreconciled database. Record elapsed recovery time and verified
   recovery point; compare against approved RTO/RPO. Only an explicit,
   authorized cutover can re-enable traffic, schedulers, workers and
   provider operations.

**Remaining blockers:** no verified production backup inventory, independent
durable deletion ledger or real isolated staging recovery evidence was
available to this phase. The fixture's ledger uses a separate disposable database. The actual deployment, independent failure domain, historical bootstrap and externally authenticated checkpoints are unverified. A database-only restore cannot recover deletion,
revocation, payment or external-action history that occurred after its
recovery point. Treat those as release blockers, not successful recovery.
