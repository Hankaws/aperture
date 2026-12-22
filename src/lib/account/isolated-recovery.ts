import {
  journalHead,
  ledgerId,
  ownerDigest,
  readDeletionJournalSnapshot,
  type JournalQuery,
} from "./deletion-journal.ts";

// No application callers. The caller must use one dedicated connection to an
// externally isolated restored DB and recheck isolation inside transactions.
// The independent journal is always read-only.
export type RestoreIsolation = {
  database: string;
  role: string;
  marker: string;
};
const RECOVERY_NAME = /^aperture_recovery_[a-z0-9_]{8,40}$/;
const HASH = /^[0-9a-f]{64}$/;
const MAX_OWNERS = 1_000_000;
const MAX_PURGES = 10_000;
const MAX_TABLES = 200;
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';

export function validateRestoreIdentity(identity: RestoreIsolation) {
  if (!RECOVERY_NAME.test(identity.database) || !RECOVERY_NAME.test(identity.role))
    throw new Error("Dedicated recovery database and login required.");
  ledgerId(identity.marker);
  return identity;
}

/** Database-level evidence only; superusers, HBA, networking, old workers and
 * future privilege changes require separate external isolation and approval. */
export async function assertRestoreIsolation(sql: JournalQuery, identity: RestoreIsolation) {
  validateRestoreIdentity(identity);
  // PostgreSQL can cache activity snapshots for the transaction. Refresh each check.
  await sql.query("select pg_stat_clear_snapshot()");
  type Evidence = {
    database: string;
    role: string;
    session_role: string;
    marker: string | null;
    owner: boolean;
    privileged: boolean;
    other_login_access: boolean;
    other_clients: boolean;
  };
  const [row] = await sql.query<Evidence>(`
    select current_database() as database,current_user::text as role,session_user::text as session_role,
      shobj_description(d.oid,'pg_database') as marker,
      d.datdba=r.oid as owner,(r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolreplication or r.rolbypassrls) as privileged,
      exists(select 1 from pg_roles a where a.rolcanlogin and not a.rolsuper and a.oid<>r.oid
        and has_database_privilege(a.oid,d.oid,'CONNECT')) as other_login_access,
      exists(select 1 from pg_stat_activity a where a.datid=d.oid and a.pid<>pg_backend_pid()) as other_clients
    from pg_database d cross join pg_roles r where d.datname=current_database() and r.rolname=current_user`);
  if (
    row?.database !== identity.database ||
    row.role !== identity.role ||
    row.session_role !== identity.role ||
    row.marker !== "aperture-isolated-recovery:" + identity.marker ||
    row.owner !== true ||
    row.privileged !== false ||
    row.other_login_access !== false ||
    row.other_clients !== false
  )
    throw new Error("Recovery database isolation not verified.");
}

type Options = {
  ledgerId: string;
  exactHead: string;
  expectedMigrations: readonly string[];
  // CLI uses assertRestoreIsolation. Fixture drivers supply their own
  // disposable-database guard and never use real recovery credentials.
  assertIsolated: () => Promise<void>;
};
type Snapshot = Awaited<ReturnType<typeof readDeletionJournalSnapshot>>;
type Owner = { owner: string; hash: string };
type Binding = { ledger_id: string; head: string };
type Counts = {
  activeJobs: number;
  enabledSchedules: number;
  sessions: number;
  verification: number;
  sandboxApprovals: number;
  agentTokens: number;
  unresolvedBilling: number;
};

async function exactSnapshot(journal: JournalQuery, options: Options) {
  const snapshot = await readDeletionJournalSnapshot(journal, options.ledgerId, options.exactHead);
  if (snapshot.head !== options.exactHead)
    throw new Error("Journal head changed; reapprove checkpoint.");
  return snapshot;
}

async function unchangedJournal(journal: JournalQuery, options: Options, initial: Snapshot) {
  const now = await exactSnapshot(journal, options);
  if (
    now.hashes.length !== initial.hashes.length ||
    now.hashes.some((hash, i) => hash !== initial.hashes[i])
  )
    throw new Error("Journal contents changed; keep recovery isolated.");
}

async function transaction<T>(
  db: JournalQuery,
  readOnly: boolean,
  action: () => Promise<T>,
): Promise<T> {
  await db.query(
    readOnly
      ? "begin isolation level repeatable read read only"
      : "begin isolation level read committed",
  );
  try {
    await db.query("set local search_path=pg_catalog,public");
    const result = await action();
    await db.query("commit");
    return result;
  } catch (error) {
    await db.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function tables(db: JournalQuery) {
  const rows = await db.query<{ table_name: string; owned: boolean; rls: boolean }>(`
    select c.relname as table_name,c.relowner=(select oid from pg_roles where rolname=current_user) as owned,
      c.relrowsecurity as rls
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p') order by c.relname`);
  // information_schema may hide tables without privileges. Inventory from
  // pg_catalog instead and refuse a partial restore or row-level filtering.
  if (
    !rows.length ||
    rows.length > MAX_TABLES ||
    rows.some((r) => !r.table_name || r.owned !== true || r.rls !== false)
  )
    throw new Error("Unexpected or inaccessible recovery table inventory.");
  return rows.map((r) => "public." + quote(r.table_name));
}

async function validateMigrations(db: JournalQuery, expected: readonly string[]) {
  const rows = await db.query<{ name: string }>(
    "select name from public._migrations order by name",
  );
  if (
    !expected.length ||
    rows.length !== expected.length ||
    rows.some((r, i) => r.name !== expected[i]) ||
    expected.some((name) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(name))
  )
    throw new Error("Restored migration ledger differs from reviewed candidate.");
}

async function owners(db: JournalQuery): Promise<Owner[]> {
  const rows = await db.query<{ table_name: string }>(`
    select c.relname as table_name from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    join pg_attribute a on a.attrelid=c.oid
    where n.nspname='public' and c.relkind in ('r','p') and a.attname='user_id'
      and a.attnum>0 and not a.attisdropped order by c.relname`);
  if (!rows.length || rows.length > MAX_TABLES) throw new Error("Unexpected ownership inventory.");
  const scopes = [
    'select "id" as owner from public."user"',
    'select "userId" as owner from public."session"',
    'select "userId" as owner from public."account"',
    "select substr(key,strpos(key,':')+1) as owner from public.rate_limit_counts where strpos(key,':')>0",
    ...rows.map((r) => "select user_id::text as owner from public." + quote(r.table_name)),
  ];
  const result = await db.query<Owner>(`
    select distinct owner,encode(public.aperture_owner_hash(owner),'hex') as hash
    from (${scopes.join(" union all ")}) scopes where owner is not null limit ${MAX_OWNERS + 1}`);
  if (result.length > MAX_OWNERS) throw new Error("Recovery ownership inventory exceeds limit.");
  const hashes = new Set<string>();
  for (const row of result) {
    if (
      typeof row.owner !== "string" ||
      !row.owner ||
      !HASH.test(row.hash) ||
      ownerDigest(row.owner) !== row.hash ||
      hashes.has(row.hash)
    )
      throw new Error("Invalid recovery ownership inventory.");
    hashes.add(row.hash);
  }
  return result;
}

async function quarantineCounts(db: JournalQuery): Promise<Counts> {
  const [row] = await db.query<Record<keyof Counts, string>>(`
    select
      (select count(*) from public.user_jobs where status in ('queued','running','paused'))::text as "activeJobs",
      (select count(*) from public.project_schedules where enabled)::text as "enabledSchedules",
      (select count(*) from public."session")::text as sessions,
      (select count(*) from public."verification")::text as verification,
      (select count(*) from public.sandbox_execution_approvals)::text as "sandboxApprovals",
      (select count(*) from public.agent_tokens)::text as "agentTokens",
      (select count(*) from public.user_settings where billing_operation_id is not null)::text as "unresolvedBilling"`);
  const keys: Array<keyof Counts> = [
    "activeJobs",
    "enabledSchedules",
    "sessions",
    "verification",
    "sandboxApprovals",
    "agentTokens",
    "unresolvedBilling",
  ];
  if (!row) throw new Error("Missing quarantine inventory.");
  return Object.fromEntries(
    keys.map((key) => {
      const n = Number(journalHead(row[key]));
      if (!Number.isSafeInteger(n)) throw new Error("Invalid quarantine inventory.");
      return [key, n];
    }),
  ) as Counts;
}

async function inspect(db: JournalQuery, snapshot: Snapshot, expected: readonly string[]) {
  await validateMigrations(db, expected);
  await tables(db);
  const [binding] = await db.query<Binding>(
    "select ledger_id::text,high_water::text as head from public.account_deletion_journal_binding where singleton",
  );
  if (
    binding?.ledger_id !== snapshot.ledgerId ||
    journalHead(binding.head) > journalHead(snapshot.head)
  )
    throw new Error("Restored primary binding missing, wrong or regressed.");
  const rows = await db.query<{ hash: string }>(
    "select encode(owner_hash,'hex') as hash from public.account_deletion_fences limit 1000001",
  );
  if (rows.length > MAX_OWNERS || rows.some((r) => !HASH.test(r.hash)))
    throw new Error("Invalid or oversized primary fences.");
  const fences = new Set(rows.map((r) => r.hash));
  const journal = new Set(snapshot.hashes);
  // An unjournaled local fence may represent unfinished deletion or missing
  // independent authorization. Never erase it or pretend to authorize it.
  const unjournaled = [...fences].filter((hash) => !journal.has(hash)).length;
  const missing = snapshot.hashes.filter((hash) => !fences.has(hash)).length;
  const matches = (await owners(db)).filter((row) => journal.has(row.hash));
  const forbidden =
    journal.has(ownerDigest("dev-user")) ||
    matches.some(({ owner }) => owner === "dev-user" || owner.startsWith("visitor:"));
  const counts = await quarantineCounts(db);
  const blockers: string[] = [];
  if (unjournaled) blockers.push("local-fence-missing-independent-authorization");
  if (forbidden) blockers.push("ineligible-owner-in-journal");
  if (matches.length > MAX_PURGES) blockers.push("restore-replay-exceeds-owner-limit");
  const clean =
    !missing &&
    !matches.length &&
    !unjournaled &&
    binding.head === snapshot.head &&
    !counts.activeJobs &&
    !counts.enabledSchedules &&
    !counts.sessions &&
    !counts.verification &&
    !counts.sandboxApprovals &&
    !counts.agentTokens;
  return {
    matches,
    report: {
      status: blockers.length
        ? ("blocked" as const)
        : clean
          ? ("database-quarantined" as const)
          : ("replay-required" as const),
      // This is NEVER a cutover authorization, even with zero claims.
      trafficAuthorized: false as const,
      verifiedJournalHead: snapshot.head,
      primaryHighWater: binding.head,
      counts: {
        ...counts,
        missingFences: missing,
        localFencesWithoutAuthorization: unjournaled,
        restoredAuthorizedOwners: matches.length,
      },
      blockers,
    },
  };
}

/** Read-only plan/verification; never return owner IDs, hashes or SQL errors. */
export async function inspectIsolatedRestore(
  db: JournalQuery,
  journal: JournalQuery,
  options: Options,
) {
  return transaction(db, true, async () => {
    await options.assertIsolated();
    const initial = await exactSnapshot(journal, options);
    const result = await inspect(db, initial, options.expectedMigrations);
    await unchangedJournal(journal, options, initial);
    await options.assertIsolated();
    return result.report;
  });
}

/** Atomic replay and database artifact quarantine. The independent journal
 * already authorized these digests. Never append, prepare billing, call a
 * provider, enable work, grant access or modify surviving billing claims. */
export async function replayIsolatedRestore(
  db: JournalQuery,
  journal: JournalQuery,
  options: Options,
  confirmation: { exactHead: string; isolationAndExternalReview: boolean },
) {
  if (!confirmation.isolationAndExternalReview || confirmation.exactHead !== options.exactHead)
    throw new Error("Explicit recovery and verified checkpoint approval required.");
  await transaction(db, false, async () => {
    await options.assertIsolated();
    const initial = await exactSnapshot(journal, options);
    // Reject concurrent application access, even if a client slipped through
    // the connection guard. External access/DDL must remain frozen.
    const locked = await tables(db);
    await db.query("lock table " + locked.join(",") + " in access exclusive mode nowait");
    await options.assertIsolated();
    if (JSON.stringify(locked) !== JSON.stringify(await tables(db)))
      throw new Error("Recovery schema changed during inspection.");
    const planned = await inspect(db, initial, options.expectedMigrations);
    if (planned.report.blockers.length)
      throw new Error("Restore replay blocked by integrity checks.");
    for (const { owner } of planned.matches)
      await db.query("select * from public.aperture_purge_account($1)", [owner]);
    for (let i = 0; i < initial.hashes.length; i += 500)
      await db.query(
        "insert into public.account_deletion_fences(owner_hash) select decode(h,'hex') from unnest($1::text[]) as t(h) on conflict do nothing",
        [initial.hashes.slice(i, i + 500)],
      );
    await db.query(
      "update public.user_jobs set status='stopped',finished_at=now() where status in ('queued','running','paused')",
    );
    await db.query("update public.project_schedules set enabled=false where enabled");
    await db.query('delete from public."session"');
    await db.query('delete from public."verification"');
    await db.query("delete from public.sandbox_execution_approvals");
    await db.query("delete from public.agent_tokens");
    const [binding] = await db.query<{ head: string }>(
      "update public.account_deletion_journal_binding set high_water=$2::bigint where singleton and ledger_id=$1::uuid and high_water<=$2::bigint returning high_water::text as head",
      [initial.ledgerId, initial.head],
    );
    if (binding?.head !== initial.head) throw new Error("Restore binding changed.");
    const verified = await inspect(db, initial, options.expectedMigrations);
    if (verified.report.status !== "database-quarantined")
      throw new Error("Restore replay postconditions failed.");
    await unchangedJournal(journal, options, initial);
    await options.assertIsolated();
  });
  // If a commit response was lost, or the journal advances after commit,
  // leave isolation in place; program never retries or allows traffic.
  const after = await inspectIsolatedRestore(db, journal, options);
  if (after.status !== "database-quarantined")
    throw new Error("Committed restore cannot be verified.");
  return after;
}
