# Recovery exercise with RPO and RTO (Phase 8.2)

This is the record of a recovery drill on **disposable databases in memory**. It is not a
measurement of the live site, and it does not approve any target. Nothing here restores,
changes or reads a production database, and no real key or account is used.

## What the drill does

`src/lib/backup/recovery-exercise.ts` runs the whole drill in one process:

1. **A made-up site.** Four people, each with a project and its files, notes, a bot and its
   chat and memory, a schedule, a finished job and a running job, and settings. Each also has
   what a copy must leave behind: a session, sign-in tokens, a saved model key, a GitHub token,
   connected tools, an agent token, a verification row, a sandbox approval and a job's payload.
   One more account was deleted before, so its deletion fence is there.
2. **The nightly copy.** The site's own `sentCopy` reads, packs and locks the copy with a key
   made for the drill, and the locked copy is kept as a file, as the nightly job keeps it.
3. **After the copy.** One person saves more work, and another deletes their account. That
   deletion is written to a separate disposable journal database (`ops/deletion-ledger.sql`).
4. **The loss and the way back.** The source is closed. The copy's length and checksum are
   compared with its receipt, another key is shown not to open it, and it is opened and checked
   to be whole. The real restore route (`/api/restore`) is asked while the site is open, closed
   for a repair, and closed for a restore. Only if it refuses in the first two cases is the copy
   put back into a fresh database with another key of its own.
5. **Deletions after the copy.** Right after the nightly restore, the account deleted after the
   copy is back, as `docs/backup.md` says. The restored database is bound to the disposable
   journal, and the isolated restore replay library (`replayIsolatedRestore`) replays the
   journal, which removes that account and fences it.
6. **The comparison.** Schema (columns, constraints, indexes, triggers, migrations) and every
   copied row, read as its owner, are compared with the snapshot taken when the copy was made.
   Schedules come back off and running jobs come back stopped, as designed.

## How to run it

```sh
node --experimental-strip-types scripts/recovery-exercise.ts
node --experimental-strip-types scripts/recovery-exercise.ts --json
```

The script takes no database address and reads no database setting. Every database is made in
memory and is gone when it ends. It exits with 0 only when every check passes and both proposed
objectives are met. `npm test` runs the same drill in `src/lib/backup/recovery-exercise.test.ts`.

On disposable PostgreSQL 16, the existing **encrypted backup and restore (PostgreSQL 16)** CI job
already rehearses the nightly copy through the built app (`scripts/test-backup-postgres.mjs`) and
the journal replay with `pg_dump`/`pg_restore` (`scripts/test-recovery-postgres.mjs`). This drill
is not added to that job, so CI does not get slower. Those rehearsals do not record RPO or RTO.

## What it checks

| Check | Meaning |
| --- | --- |
| `copyWholeAndLocked` | Length and checksum match the receipt, another key does not open it, and it is whole. |
| `leftOutValuesAbsentFromCopy`, `leftOutColumnsAbsentFromCopy`, `leftOutTablesAbsentFromCopy` | No session, sign-in token, saved key, GitHub token, connected tool, agent token or job payload is in the opened copy. |
| `restoreRefusedUnlessClosedForRestore` | `/api/restore` answers 404 to GET and POST while the site is open or closed for a repair. |
| `schemaMatches` | The restored schema and migration list equal the source's. |
| `restoredDataMatchesSnapshot` | Every copied row equals the snapshot, apart from columns left out, schedules off and running jobs stopped. |
| `workSavedAfterCopyIsNotRestored` | Work saved after the copy is not there: the recovery point is the copy. |
| `resealedWithNewSiteKey` | Restored content is sealed with the new database's key. |
| `deletedAfterCopyReturnsBeforeReplay` | Shows why the journal replay is needed. |
| `survivorsIntactAfterReplay` | After the replay, the other people's projects and files are still there, and the account deleted after the copy is gone. |
| `leftOutValuesAbsentFromRestoredDatabase`, `signInsAndSavedKeysAbsent` | Sessions, verification rows, agent tokens, approvals, saved keys and sign-in tokens are absent afterwards. |
| `deletionFencesIntact` | The account deleted before the copy and the one deleted after it are both fenced, and neither can be made again. |
| `jobsStoppedAndSchedulesOff` | No job runs and no schedule is on. |
| `ownersKeptApart` | Each remaining person still owns only their own project. |

## Measured on this drill

Three runs on 25 December 2026, on the development machine, with PGLite. The copy held 4
accounts, 4 projects and 54 rows, about 4.4 KB locked.

| Step | Run 1 | Run 2 | Run 3 |
| --- | --- | --- | --- |
| Make, pack and lock the copy (before any loss, not in the RTO) | 81 ms | 76 ms | 80 ms |
| Open and check the copy | 25 ms | 23 ms | 25 ms |
| Put it back | 53 ms | 51 ms | 52 ms |
| Replay deletions from the journal | 63 ms | 61 ms | 62 ms |
| Compare, before and after the replay | 70 ms | 70 ms | 67 ms |
| **Measured RTO** | **211 ms** | **206 ms** | **206 ms** |

The copy was 116–124 ms old when the drill lost the database.

These numbers are **disposable-database drill measurements** of a tiny made-up site. They leave
out everything a person and the host do in a real recovery: finding and downloading the copy,
publishing the site closed for a restore, waiting five minutes, sending the copy, publishing the
open site again, and checking it (`docs/backup.md`). They say nothing about the live site's size
or speed.

## RPO from the backup schedule

- A copy is made every night at 03:23 UTC, so up to **24 hours** of work can be lost if every
  nightly run succeeds on time.
- GitHub can start a scheduled run hours late. How late is not promised, so the proposal assumes
  up to **6 hours**.
- If the newest copy is of an empty database, an older one is used, which adds another day.
- "Site watch" opens an issue when the last copy is more than three days old.

So the worst recovery point with every copy on time is **30 hours** under that assumption, and
**54 hours** if one copy is missed or unusable.

## Proposed targets, awaiting the owner's approval

| Objective | Proposal | Basis |
| --- | --- | --- |
| RPO | 30 hours | One nightly interval (24 h) plus an assumed delay of up to 6 h. |
| RTO | 4 hours | Time for the owner to notice, close the site, wait, put the copy back, open it and check it. Not measured on the live site. |

**Neither target is approved.** The owner decides whether to accept or change them. A timed
rehearsal with representative volume on a separately provisioned staging database is still
needed before either can be claimed for the live site, as the
[disaster recovery gate](disaster-recovery.md) says.

## Not covered

- The live site, its size, and real GitHub schedule delays.
- PostgreSQL 16 timings for this drill (the CI rehearsals above are untimed).
- The operator isolation checks of the replay tool, which need PostgreSQL roles; the drill uses
  the same replay library with a disposable-database guard, as the existing fixture does.
- Production backup inventory, key custody and an authorized cutover.
