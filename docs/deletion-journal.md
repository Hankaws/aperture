# Independent deletion journal — provisioning and recovery gate

Phase 5.10 introduces an independent PostgreSQL journal for the real-database
account deletion path. It is deliberately **not** auto-created by an app
request or an ordinary primary migration. The test service is disposable.
A physical independent instance, credential provisioning, historical bootstrap,
external checkpoints, backups and operational approval remain prerequisites
before deploying this release.

## Grok's hosting has no journal

Grok's hosting takes no settings of ours, so it can never name a journal. There
(`DATABASE_URL` and the deployer's `GROK_PROJECT_ID` set, neither
`APERTURE_DELETION_LEDGER_*` setting present) an account is deleted without one:
the same billing claim, fence and purge, in the primary database alone.

What that gives up: if the database is ever restored from an older backup, an
account deleted after that backup comes back, and nothing outside the database
says so. On Grok that takes one of the [nightly copies](backup.md), if the owner
has set them up; the privacy page then says so. Every other host still refuses a
deletion without a journal, and so does a database that has ever been bound to
one. When a site moves off Grok, its fences are the historical hashes of step 3
below.

## Protocol and failure behavior

1. With a real primary, connect to the configured TLS-verified journal, check
   its identity and that its head has not regressed behind the bound primary
   checkpoint. An unavailable, unbound or misconfigured journal refuses the
   deletion **before** attempting a billing cancellation.
2. Acquire the existing durable per-owner deletion claim and verify/settle
   payment-provider state. An uncertain provider operation retains its claim;
   no journal authorization is recorded before settlement is known.
3. Prepare the exact claimed deletion on the primary, under the existing
   exclusive owner lock. Stop active job claims, disable that owner's schedules
   and persist its hash fence. The owner is now denied authenticated server
   reads/writes, even if the process disappears. Preserve the claim on any
   subsequent failure.
4. Append the SHA-256 digest of the verified owner ID to the independent
   journal through its narrowly granted function. The journal serializes
   inserts, assigns contiguous sequence numbers without gaps on rollback,
   and returns the same sequence for repeated digests.
5. Only after acknowledging the independent authorization, complete the exact
   fenced deletion claim on the primary. Check ledger identity, receipt and
   monotonic high-water mark. Purge the account and update the checkpoint in
   the same database transaction. An old app instance's previous claimed-purge
   function now rejects the request.

Journal entries are **authorized deletions**, not confirmation that the local
purge finished. They intentionally precede the destructive transaction so a
restore from an older primary backup must honor them. No raw account ID, email,
payment IDs, session, or secrets are stored in the independent journal. Digests
are still restricted operational data. Only trusted server code may append
them; a compromised writer or journal owner is outside this guarantee.

If preparation or receipt acknowledgment is uncertain, or the final transaction
rolls back, support must reconcile the exact pending claim. A fenced owner
with a remaining settings row and matching `delete` claim needs investigation.
After verifying settled billing and the local fence, retrieve/append its
digest idempotently and verify the independent receipt/checkpoint before
completing the claim. Never clear the claim or fence merely to let a retry
succeed. Concurrent newer checkpoints can also cause an older receipt to be
refused: obtain a fresh idempotent acknowledgment during reconciliation, not
another payment operation. If the primary is lost before the independent
append happens, an unfinished authorization may not be in the journal;
reconcile unfinished requests and provider records before opening recovery
traffic. No deletion is reported successful before the independent append and
primary purge both succeed.

## Prerequisites for authorized operators

1. Provision a separate PostgreSQL 16 service in an independent failure
   domain, with separately controlled backup/restore, administrator and writer
   credentials. Distinct hostnames alone are **not proof of independence**.
   Apply `ops/deletion-ledger.sql` exactly once there as the schema owner,
   **never on the primary**. Record the generated ledger UUID. Configure
   verified TLS; do not weaken certificate verification.
2. Provision dedicated non-owner roles, no DDL or inherited broad privileges.
   On the journal only, grant the app writer schema USAGE and EXECUTE on
   `aperture_deletion_journal.probe(uuid)` and
   `aperture_deletion_journal.append_authorization(uuid,bytea)`. Grant
   the separate recovery reader schema USAGE and SELECT on
   `aperture_deletion_journal.state` and `aperture_deletion_journal.authorizations`;
   do not grant it write or append rights. Restrict connection access and test
   these roles; the SQL script revokes PUBLIC access.
3. With old writers/deletion traffic stopped and after reviewing migration
   0045, reconcile every historical hash already in the primary's
   `account_deletion_fences` into the journal through the authorized append
   function. Verify existing authorization/pending-claim semantics with
   billing records where applicable. Use an independently authenticated
   complete snapshot of the journal, verify every primary fence is included,
   record its latest verified head outside both databases, and only then have
   an approved operator initialize the singleton primary
   `account_deletion_journal_binding` with the ledger UUID and verified
   high-water mark. Do not bind an empty journal if older fences exist. Do not
   overwrite an existing binding to work around a regression. There is no
   automatic bootstrap, mutation command, or authorization to run these
   actions on production.
4. Set **server-only** `APERTURE_DELETION_LEDGER_DATABASE_URL` (separate writer
   URL, requires `sslmode=verify-full`) and
   `APERTURE_DELETION_LEDGER_ID` (expected UUID). The real-database deletion
   path intentionally refuses to run without a reachable correctly bound
   journal. The no-database PGlite preview path is explicit local-only;
   preview must not receive remote journal credentials. Drain old versions
   before cutover so no previous code path or low-level operator purge
   bypasses the journal.
5. Independently retain authenticated journal checkpoint records and encrypted
   backups. A UUID and monotonic sequence detect wrong instances and missing
   entries within a verified prefix; they do not prove a supplied checkpoint
   is current or protect against malicious administrator rollback/rewrite.
   Loss of both primary and journal or their latest independently verified
   checkpoints is a release-blocking failure.

## Read-only recovery export

For an authorized recovery operator, a separate reader connection and an
independently verified minimum checkpoint are required:

```sh
# Supply credentials securely as environment variables, not shell arguments.
# APERTURE_DELETION_LEDGER_READER_URL, APERTURE_DELETION_LEDGER_ID,
# APERTURE_DELETION_LEDGER_MIN_HEAD (verified independently).
node --experimental-strip-types scripts/export-deletion-journal.mjs /restricted/new-manifest.json
```

The reader uses a repeatable-read, read-only transaction, checks UUID, minimum
head and every contiguous sequence through the pinned head. The bounded export
fails for a gap, unexpected head, duplicate entry, or more than one million
records. It writes an exclusively created mode-0600 file, never overwriting
one or printing digests or secrets. The manifest itself is **not encrypted or
signed** by this helper; use an approved restricted, encrypted destination
and independent integrity/authenticity controls. A fresh verified checkpoint
must come from an independent trusted source; do not use an arbitrary stale
number just to pass export. Keep journal activity frozen or reconcile later
entries before recovery cutover.

The disposable recovery fixture uses precisely this journal protocol, a separate
database outside the primary backup and an independently retained minimum
checkpoint. It drops the source, reads the journal afterward and restores two
archives, reconciles every hash, preserves unmatched fences, and advances the
restored primary checkpoint. The fixture's reconciliation code is **not**
a production purge command. A reviewed production recovery/reconciliation
tooling and operator process must account for pending/unfinished operations,
revocations, payment-provider state and runtime access before enabling traffic.

## Operational inspection and prepared-claim reconciliation

See [restricted deletion recovery operations](deletion-recovery-operations.md)
for the read-only aggregate health check and explicit one-claim recovery
command. These tools do not replace the independently verified checkpoint,
provider settlement, provisioning or isolated restore/cutover process.

## Evidence and remaining limitations

Local tests cover read/write configuration, writer-role denial of direct table
access, wrong identity and malformed digest, lost independent acknowledgment,
outage before append, retained claim and fenced reads/writes, stopped work,
rolled-back final purge, idempotent retry, other-owner isolation and rejected
regressed/gapped snapshots. The PostgreSQL 16 recovery CI driver also races
independent connections appending the same and different digests, verifies
rollback creates no sequence gap, and restores while a separate test database
continues to retain its ledger.

These tests use separate disposable databases, not deployed physically
independent infrastructure. Backups/checkpoints, historical bootstrap,
operational alerting for stranded claims, real-provider reconciliation,
authenticated staging and production recovery readiness have not been
verified. Never merge/deploy this gating change before those prerequisites
are explicitly approved.
