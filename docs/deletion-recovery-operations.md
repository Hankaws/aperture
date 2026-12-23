# Deletion recovery operations (restricted operator tooling)

Apply primary migration 0046 only as part of the reviewed candidate. This adds
read-only inspection functions, not an additional deletion endpoint. Follow the
[independent journal provisioning and historical bootstrap requirements](deletion-journal.md)
first. Provision independently controlled credentials, checkpoints and backups.
No production credentials, scheduler, journal deployment or recovery cutover are
configured by this change.

## Read-only monitoring

Use a restricted primary role with EXECUTE on
`public.aperture_deletion_recovery_binding()` and
`public.aperture_deletion_recovery_inventory()`, and a separate journal reader
with SELECT only on `aperture_deletion_journal.state` and
`aperture_deletion_journal.authorizations` and the appropriate schema USAGE.
Grant no direct primary table reads, mutation, append, or exact-claim lookup to
the monitoring role. The inspection functions use a fixed search path, expose
pseudonymous digests internally, and disallow PUBLIC execution. Restrict roles,
connection access, logs and database privileges; review the functions' trusted
owner and control DDL in the public application schema.

Supply these variables through an approved secret/environment mechanism:

| Variable | Purpose |
| --- | --- |
| `APERTURE_RECOVERY_PRIMARY_READER_URL` | Primary PostgreSQL TLS reader URL (`sslmode=verify-full`) |
| `APERTURE_DELETION_LEDGER_READER_URL` | Independent journal TLS reader URL, different host |
| `APERTURE_DELETION_LEDGER_ID` | Expected journal UUID |
| `APERTURE_DELETION_LEDGER_MIN_HEAD` | Independently authenticated current minimum sequence |
| `APERTURE_DELETION_OVERDUE_SECONDS` | Alert age, 60–604800 seconds, default 300 |

From the repository root with dependencies installed:

```sh
node --experimental-strip-types scripts/check-deletion-journal.mjs
```

The process opens read-only database sessions with verified TLS and bounded
connection and statement timeouts. It verifies the contiguous journal prefix,
takes one coherent primary inventory observation, and rechecks the journal
head; changed heads trigger up to three read-only attempts. A stale checkpoint
or malicious administrator is not detected solely by these consistency checks.
Use independently authenticated checkpoints. No identities, digests, raw SQL
errors, credentials or payment data are printed.

- Exit 0: verified healthy observation. Fresh claims may still be in flight.
- Exit 1: integrity mismatch or overdue claim. Alert on-call staff; investigate.
- Exit 2: unable to verify (configuration, connectivity, timeout, unstable
  observation, unexpected data, or other failure). Treat as unhealthy.

The aggregate counters separate unfenced claims awaiting billing authorization,
fenced claims awaiting independent append, and fenced claims awaiting local
purge. A completed local fence without journal authorization, journal hash
without primary fence, wrong or regressed binding, fenced residual data without
claim, or active fenced work blocks reconciliation. An overdue claim alone
allows a targeted operator decision. All errors must be reviewed; do not erase
a fence, clear a billing claim or lower a checkpoint to make a report healthy.

Run at a reviewed low frequency from a private external scheduler only after
measuring overhead on representative data. Inventory scans every public
ownership-bearing base table and the complete verified journal prefix; it is
not a cheap public health endpoint. Timeout or oversized observations intentionally
cannot pass the health check. Route missing runs and exits 1/2 to an approved
on-call destination. No alert routing or external schedule is enabled here.

## One exact already-prepared claim

A support-authorized operator first drains the original billing/deletion worker
and reconciles provider records (checkout, subscription, pending payment, and
refund decisions where applicable). Unknown billing outcome, unfenced requests,
or a restore missing a primary fence must be escalated; do not use this tool
to authorize a new deletion. The operator's assertion does not itself query
or prove provider settlement. Grant the dedicated planning reader the two
monitoring functions and additionally
`public.aperture_deletion_recovery_claim(text,text)`. Supply exact private
`APERTURE_RECOVERY_OWNER_ID` and `APERTURE_RECOVERY_OPERATION_ID` through
restricted environment variables. Do not put these in tickets, shell arguments
or logs.

```sh
node --experimental-strip-types scripts/reconcile-prepared-deletion.mjs
```

Default mode has no writer connections. `eligible` means the exact deletion
claim, identity, local fence, and stopped work were verified with no global
integrity blockers, not permission to delete absent independent approval.
`already-completed` means the verified fence and journal hash remain and
owned rows are absent; the old exact claim ID is no longer stored, so this
cannot prove which operation originally completed the deletion. No mutation
occurs. Other results are blocking conditions, not recovery instructions.

Only after independent approval and confirmed settlement, supply
`APERTURE_RECOVERY_CONFIRM_OPERATION_ID` equal to the exact claim,
`APERTURE_RECOVERY_PRIMARY_WRITER_URL` and
`APERTURE_DELETION_LEDGER_DATABASE_URL`. The primary write role needs the
existing exact completion procedure and its required underlying privileges;
use a separate tightly restricted operator account, not an elevated monitor.
The journal writer receives only its established append/read-receipt
capabilities. Each writer must match its respective reader host, port and
database. No default application database URL is accepted.

```sh
node --experimental-strip-types scripts/reconcile-prepared-deletion.mjs --apply --confirm-settled
```

The tool re-inspects the actual primary writer and verifies the independent
journal writer checkpoint, idempotently appends the authorization, invokes the
existing locked exact-claim completion and independently verifies completion
through the readers. No provider calls, claim acquisition, clearing or
automatic retries occur. Apply errors may follow a committed append or purge;
return to plan mode, inspect the state with authorized personnel, and never
blindly retry. Exit 0 indicates eligible plan or verified completed/no-op;
exit 1 indicates a blocking decision; exit 2 indicates incomplete verification
or reconciliation.

The tooling does **not** replay journal-only authorizations into an old
restored primary, unblock unfinished billing, revoke remote work already
accepted by providers, certify a recovered production environment, or authorize
a rollout. A missing fence blocks this command even when an independent
authorization is present. Maintain isolation and follow the disaster recovery
gate. The separate [isolated restore replay tool](isolated-restore-replay.md)
can reconcile journal-only authorizations on an isolated restoration; it
never enables traffic and requires additional independent approvals.
