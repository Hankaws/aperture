import {
  isCurrent,
  isSealed,
  openSecret,
  planReseal,
  type SecretKeys,
  type SecretsKey,
} from "./secret-box.ts";

/** Runs one parameterised statement and returns its rows. */
export type Query = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

type ActiveKeys = SecretKeys & { current: SecretsKey };
type Column = {
  table: string;
  id: string;
  column: string;
  secondId?: string;
  storage?: "files";
  /** Settings says how it ends, so its last four characters stay readable. */
  showsEnd?: true;
};

/** Every column that holds a saved credential, with its table's row key. */
export const SECRET_COLUMNS = [
  { table: "user_settings", id: "user_id", column: "grok_key", showsEnd: true },
  { table: "user_settings", id: "user_id", column: "openai_key", showsEnd: true },
  { table: "user_settings", id: "user_id", column: "anthropic_key", showsEnd: true },
  { table: "user_settings", id: "user_id", column: "gemini_key", showsEnd: true },
  { table: "user_settings", id: "user_id", column: "deepseek_key", showsEnd: true },
  { table: "user_settings", id: "user_id", column: "custom_key", showsEnd: true },
  { table: "user_settings", id: "user_id", column: "github_token", showsEnd: true },
  { table: "user_settings", id: "user_id", column: "mcp_json" },
  { table: "user_agents", id: "id", column: "token_enc" },
  { table: "hosted_check_repos", id: "id", column: "hook_secret" },
] as const satisfies readonly Column[];

/** Every persisted field written with sealText/sealFiles. SQL identifiers are constants. */
export const CONTENT_COLUMNS = [
  { table: "user_workspaces", id: "user_id", column: "name" },
  { table: "user_workspaces", id: "user_id", column: "files", storage: "files" },
  { table: "user_projects", id: "id", column: "name" },
  { table: "project_workspaces", id: "project_id", column: "files", storage: "files" },
  { table: "user_bots", id: "id", column: "name" },
  { table: "user_bots", id: "id", column: "personality" },
  { table: "user_bot_chats", id: "bot_id", column: "entries" },
  { table: "user_bot_chats", id: "bot_id", column: "last_line" },
  { table: "user_bot_chats", id: "bot_id", column: "title" },
  { table: "user_bot_memory", id: "id", column: "text" },
  { table: "user_my_bot", id: "user_id", column: "name" },
  { table: "user_jobs", id: "id", column: "instruction" },
  { table: "user_jobs", id: "id", column: "payload" },
  { table: "user_jobs", id: "id", column: "result_text" },
  { table: "user_jobs", id: "id", column: "result_edits" },
  { table: "user_jobs", id: "id", column: "error" },
  { table: "user_jobs", id: "id", column: "result_memory_receipt" },
  { table: "user_job_steps", id: "job_id", secondId: "step", column: "result" },
  { table: "project_schedules", id: "id", column: "instruction" },
  { table: "project_agent_teams", id: "id", column: "definition" },
  {
    table: "project_agent_memory",
    id: "user_id",
    secondId: "project_id",
    column: "sealed_notes",
  },
] as const satisfies readonly Column[];

const BATCH_SIZE = 50;
const LARGE_VALUE_BATCH_SIZE = 5;

/** Both supported files encodings: JSONB {_sealed: text} and a JSONB string. */
function sealedValue(c: Column): string {
  if (c.storage !== "files") return c.column;
  const col = c.column;
  return `case when jsonb_typeof(${col}) = 'object' then
    case when ${col} ? '_sealed' and ${col} - '_sealed' = '{}'::jsonb
      then ${col}->>'_sealed' end
    when jsonb_typeof(${col}) = 'string' then ${col} #>> '{}' end`;
}

function rowKeys(c: Column): string[] {
  return c.secondId ? [c.id, c.secondId] : [c.id];
}

/** Keyset pagination bounds a page of ciphertext without skipping rows after a rewrite. */
async function* pages(query: Query, c: Column, where: string, initial: unknown[]) {
  const ids = rowKeys(c);
  const value = c.storage === "files" ? `${c.column}::text` : c.column;
  let cursor: unknown[] = [];
  const batchSize =
    c.storage === "files" || c.column === "payload" ? LARGE_VALUE_BATCH_SIZE : BATCH_SIZE;
  while (true) {
    const params = [...initial, ...cursor, batchSize];
    const after = cursor.length
      ? ` and (${ids.join(", ")}) > (${ids.map((_, i) => "$" + (initial.length + i + 1)).join(", ")})`
      : "";
    const rows = await query(
      `select ${ids.map((id, i) => `${id} as key_${i}`).join(", ")}, ${value} as value
        from ${c.table} where (${where})${after} order by ${ids.join(", ")} limit $${params.length}`,
      params,
    );
    if (!rows.length) return;
    yield rows;
    if (rows.length < batchSize) return;
    const last = rows[rows.length - 1]!;
    cursor = ids.map((_, i) => last[`key_${i}`]);
  }
}

type Stored = {
  value: string;
  encode: (next: string) => string;
};

/** Preserve the JSONB representation; never mistake a legacy files map for ciphertext. */
function unpack(c: Column, raw: unknown): Stored | null {
  if (c.storage !== "files") {
    return typeof raw === "string" && raw !== "" ? { value: raw, encode: (next) => next } : null;
  }
  const document: unknown = JSON.parse(String(raw));
  if (typeof document === "string") {
    if (!isSealed(document)) {
      // An unusual double-encoded document is not a format the sweep writes.
      // Do not report a nested encrypted envelope as ordinary plaintext.
      const nested: unknown = JSON.parse(document);
      if (!plainFiles(nested)) throw new Error("Unsupported files document");
    }
    return { value: document, encode: (next) => JSON.stringify(next) };
  }
  if (document && typeof document === "object" && !Array.isArray(document)) {
    const record = document as Record<string, unknown>;
    if (Object.keys(record).length === 1 && "_sealed" in record) {
      if (typeof record._sealed !== "string" || !record._sealed)
        throw new Error("Invalid files envelope");
      if (!isSealed(record._sealed) && !plainFiles(JSON.parse(record._sealed), true))
        throw new Error("Invalid plaintext files envelope");
      return { value: record._sealed, encode: (next) => JSON.stringify({ _sealed: next }) };
    }
    if (!Object.keys(record).length) return null;
    if (!plainFiles(record)) throw new Error("Invalid legacy files map");
    return {
      value: "",
      encode: () => {
        throw new Error("Not an encrypted envelope");
      },
    };
  }
  throw new Error("Invalid files document");
}

function plainFiles(value: unknown, allowReservedPath = false): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    (allowReservedPath || !(Object.keys(record).length === 1 && "_sealed" in record)) &&
    Object.values(record).every((file) => typeof file === "string")
  );
}

type SweepCounts = { changed: number; unreadable: number; conflicted: number };

async function rotateColumns(
  query: Query,
  keys: ActiveKeys,
  columns: readonly Column[],
  credentials: boolean,
): Promise<SweepCounts> {
  const counts: SweepCounts = { changed: 0, unreadable: 0, conflicted: 0 };
  for (const c of columns) {
    const value = sealedValue(c);
    const where = credentials
      ? `${value} is not null and ${value} <> '' and ${value} not like $1`
      : `(${value} like 'aperture.v1:%' or ${value} like 'aperture.v2:%') and ${value} not like $1`;
    // Without a readable end, two colons stand side by side: one that has it is sealed again.
    const settled = `aperture.v2:${keys.current.kid}:${c.showsEnd ? "" : ":"}%`;
    for await (const rows of pages(query, c, where, [settled])) {
      for (const row of rows) {
        const stored = unpack(c, row.value);
        if (!stored || (!credentials && !isSealed(stored.value))) continue;
        const plan = planReseal(stored.value, keys, { showsEnd: Boolean(c.showsEnd) });
        if (plan.kind === "unreadable") counts.unreadable += 1;
        if (plan.kind !== "reseal") continue;
        const ids = rowKeys(c);
        const cast = c.storage === "files" ? "::jsonb" : "";
        // Compare the complete original column and complete primary key. Do not
        // change revision, owner, updated_at, or any other application field.
        const written = await query(
          `update ${c.table} set ${c.column} = $1${cast}
           where ${ids.map((id, i) => `${id} = $${i + 2}`).join(" and ")}
           and ${c.column} = $${ids.length + 2}${cast} returning 1`,
          [stored.encode(plan.next), ...ids.map((_, i) => row[`key_${i}`]), row.value],
        );
        if (written.length) counts.changed += 1;
        else counts.conflicted += 1;
      }
    }
  }
  return counts;
}

/** Credential sweep retains its original contract, including plaintext migration. */
export async function reencryptSecrets(
  query: Query,
  keys: ActiveKeys,
): Promise<{ changed: number; unreadable: number }> {
  const { changed, unreadable } = await rotateColumns(query, keys, SECRET_COLUMNS, true);
  return { changed, unreadable };
}

/** Rotate only already-sealed content. Legacy plaintext remains readable as before. */
export async function reencryptStorage(query: Query, keys: ActiveKeys): Promise<SweepCounts> {
  const secrets = await rotateColumns(query, keys, SECRET_COLUMNS, true);
  const content = await rotateColumns(query, keys, CONTENT_COLUMNS, false);
  return {
    changed: secrets.changed + content.changed,
    unreadable: secrets.unreadable + content.unreadable,
    conflicted: secrets.conflicted + content.conflicted,
  };
}

type AuditCounts = { current: number; old: number; unreadable: number; plaintext: number };

/**
 * Read-only verification, including authentication of current-key boxes.
 * Counts only: no primary keys, key material, ciphertext, or plaintext.
 * Run after old writers are stopped; this cannot fence a concurrent deployment.
 */
export async function auditEncryptedStorage(query: Query, keys: ActiveKeys) {
  const fields: Record<string, AuditCounts> = {};
  let retirementBlocked = false;
  for (const [columns, credentials] of [
    [SECRET_COLUMNS, true],
    [CONTENT_COLUMNS, false],
  ] as const) {
    for (const c of columns) {
      const counts: AuditCounts = { current: 0, old: 0, unreadable: 0, plaintext: 0 };
      for await (const rows of pages(query, c, `${c.column} is not null`, [])) {
        for (const row of rows) {
          let stored: Stored | null;
          try {
            stored = unpack(c, row.value);
          } catch {
            counts.unreadable += 1;
            continue;
          }
          if (!stored) continue;
          if (!isSealed(stored.value)) {
            counts.plaintext += 1;
            continue;
          }
          const plain = openSecret(stored.value, keys);
          if (plain === null || plain === "") {
            counts.unreadable += 1;
            continue;
          }
          if ("storage" in c && c.storage === "files") {
            try {
              if (!plainFiles(JSON.parse(plain), true)) throw new Error("Invalid sealed files");
            } catch {
              counts.unreadable += 1;
              continue;
            }
          }
          if (isCurrent(stored.value, keys.current)) counts.current += 1;
          else counts.old += 1;
        }
      }
      fields[`${c.table}.${c.column}`] = counts;
      if (counts.old || counts.unreadable || (credentials && counts.plaintext))
        retirementBlocked = true;
    }
  }
  return { fields, retirementBlocked };
}
