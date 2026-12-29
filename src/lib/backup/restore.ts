/**
 * Puts a copy back into an empty database, in small steps that can each be sent again. Who may do
 * that, and only while the site is closed for it, is for the caller to check: src/routes/api/restore.ts.
 *
 * Every step is one transaction of its own (`query`), and the mark in credential_recovery says which
 * copy it belongs to. With that mark the site treats the accounts as after any other recovery:
 * docs/credential-recovery.md.
 */
import { sealFiles, sealText } from "../security/at-rest.ts";
import type { Query } from "../security/reencrypt.ts";
import type { CopyHead, CopyRow } from "./copy.ts";
import { COPIED, quoted, sealedColumns } from "./tables.ts";

/**
 * Migrations that leave every row from before them as it was, so that a copy made without them can
 * be put back into a database that has them. backup.test.ts asks about each new one.
 */
export const LEAVES_ROWS: readonly string[] = [
  "0056_billing_webhook_deliveries.sql",
  "0057_billing_org_members.sql",
  "0058_billing_seats.sql",
  "0059_staff_admin_rbac.sql",
];

/** Said to the owner as it is. Nothing was changed when one of these is thrown. */
export class CannotRestore extends Error {}

const UNFINISHED = ["queued", "running", "paused"];

/** Why a copy does not fit this database's tables; null when it does. */
export function misfit(copy: Pick<CopyHead, "version" | "migrations">, here: readonly string[]) {
  const lacks = copy.migrations.filter((name) => !here.includes(name));
  if (lacks.length > 0)
    return `The copy is from a newer version than this site. Publish version ${copy.version}, closed for the copy, and try again.`;
  const extra = here.filter((name) => !copy.migrations.includes(name));
  const changes = extra.filter((name) => !LEAVES_ROWS.includes(name));
  if (changes.length > 0)
    return `The copy is from version ${copy.version}, and this site's tables have changed since: ${changes.join(", ")}. It fits a database that only version ${copy.version} has used.`;
  return null;
}

/**
 * Makes the database ready for this copy. It has to be empty, or to hold a part of the same copy.
 * `replace` says how many accounts may be removed for it, and has to be the exact number.
 */
export async function startRestore(
  query: Query,
  copy: CopyHead,
  replace?: number,
): Promise<{ accounts: number }> {
  // One at a time: a second one waits here, and then finds the first one's mark.
  await query("lock table public.credential_recovery in share row exclusive mode", []);
  const ran = await query('select name from public."_migrations"', []);
  const why = misfit(
    copy,
    ran.map((row) => String(row.name)),
  );
  if (why) throw new CannotRestore(why);
  const [journal] = await query("select 1 from public.account_deletion_journal_binding", []);
  if (journal)
    throw new CannotRestore(
      "This site keeps a journal of deleted accounts, and this way back does not read it. Follow docs/disaster-recovery.md.",
    );

  const [found] = await query(
    `select (select count(*)::int from public."user") as accounts,
       exists(select 1 from public.credential_recovery where recovery_id = $1::uuid) as same`,
    [copy.id],
  );
  const accounts = Number(found!.accounts);
  if (accounts > 0 && (!found!.same || replace !== undefined)) {
    if (replace !== accounts && found!.same)
      throw new CannotRestore(
        `This site has a part of this copy already, with ${accounts} accounts. To go on with it, leave out --replace.`,
      );
    if (replace !== accounts)
      throw new CannotRestore(
        `This site has ${accounts} ${accounts === 1 ? "account" : "accounts"} already. Only an empty one takes a copy. To remove them first, with everything they saved, add: --replace ${accounts}`,
      );
    await removeAccounts(query);
  }
  await query(
    `insert into public.credential_recovery as r (recovery_id, not_before)
       values ($1::uuid, clock_timestamp())
     on conflict (singleton) do update set recovery_id = excluded.recovery_id,
       not_before = greatest(r.not_before, excluded.not_before)
     where r.recovery_id <> excluded.recovery_id`,
    [copy.id],
  );
  return { accounts: replace === undefined ? accounts : 0 };
}

/** Their owners did not ask for it: no fence may stay that would refuse the same accounts from the copy. */
async function removeAccounts(query: Query) {
  await query(
    "create temporary table fences_before on commit drop as select owner_hash from public.account_deletion_fences",
    [],
  );
  const owners = await query('select id from public."user"', []);
  for (const { id } of owners) await query("select public.aperture_purge_account($1)", [id]);
  await query(
    "delete from public.account_deletion_fences where owner_hash not in (select owner_hash from fences_before)",
    [],
  );
  // Shared between accounts, so deleting one leaves it. Nobody is left to share it now.
  await query("delete from public.billing_orgs", []);
}

/** A row as this site keeps it: sealed with its own key, and nothing that would start to run. */
function kept({ table, row, sealed = [] }: CopyRow, now: string): Record<string, unknown> {
  const next = { ...row };
  for (const { column, files } of sealedColumns(table)) {
    const plain = next[column];
    if (plain === null || plain === undefined || sealed.includes(column)) continue;
    next[column] = files
      ? (JSON.parse(sealFiles(plain as Record<string, string>)) as unknown)
      : sealText(String(plain));
  }
  if (table === "user_jobs" && UNFINISHED.includes(String(next.status))) {
    next.status = "stopped";
    next.finished_at = now;
  }
  if (table === "project_schedules") next.enabled = false;
  return next;
}

/** Puts rows back, in the order of the copy. Rows that are there already stay as they are. */
export async function putRows(query: Query, copy: string, rows: readonly CopyRow[], now: string) {
  const [mark] = await query(
    "select 1 from public.credential_recovery where recovery_id = $1::uuid",
    [copy],
  );
  if (!mark) throw new CannotRestore("This site is not waiting for this copy. Start again.");
  const strange = rows.find((row) => !COPIED.some(({ table }) => table === row.table));
  if (strange) throw new CannotRestore(`This version keeps no table ${strange.table}.`);
  for (const { table, columns } of COPIED) {
    const own = rows.filter((row) => row.table === table).map((row) => kept(row, now));
    if (own.length === 0) continue;
    const given = Object.keys(own[0]!);
    const unknown = given.filter((column) => !columns.includes(column));
    if (unknown.length > 0)
      throw new CannotRestore(`This version keeps no ${unknown.join(", ")} in ${table}.`);
    const list = given.map(quoted).join(", ");
    const put = await query(
      `insert into public.${quoted(table)} (${list}) overriding system value
         select ${list} from jsonb_populate_recordset(null::public.${quoted(table)}, $1::jsonb)
       on conflict do nothing ${table === "user_jobs" ? "returning id" : ""}`,
      [JSON.stringify(own)],
    );
    // The database notes every new job as an event, which its owner would see as news.
    if (table === "user_jobs")
      await query("delete from public.user_job_events where job_id = any($1::text[])", [
        put.map((row) => row.id),
      ]);
  }
}

/** After the last row: what has to follow from them, and how many each table has now. */
export async function endRestore(query: Query): Promise<Record<string, number>> {
  await query(
    `select setval(pg_get_serial_sequence('public.project_execution_policy_events', 'id'),
       greatest((select max(id) from public.project_execution_policy_events), 1))`,
    [],
  );
  await query(
    `select setval(pg_get_serial_sequence('public.admin_audit_log', 'id'),
       greatest((select max(id) from public.admin_audit_log), 1))`,
    [],
  );
  const counts: Record<string, number> = {};
  for (const { table } of COPIED) {
    const [row] = await query(`select count(*)::int as n from public.${quoted(table)}`, []);
    counts[table] = Number(row!.n);
  }
  return counts;
}
