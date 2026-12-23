/**
 * Disposable recovery rehearsal only. All identities, keys and archives are
 * synthetic. This is not a production backup or destructive maintenance tool.
 */
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { withBillingOperation } from "../src/lib/billing/operation-lock.ts";
import {
  completePreparedDeletion,
  planPreparedDeletion,
  sampleDeletionRecovery,
} from "../src/lib/account/deletion-recovery.ts";
import {
  journaledAccountDeletion,
  readDeletionJournalSnapshot,
  remoteDeletionJournal,
} from "../src/lib/account/deletion-journal.ts";
import {
  inspectIsolatedRestore,
  replayIsolatedRestore,
} from "../src/lib/account/isolated-recovery.ts";
import { sessionIsLive } from "../src/lib/auth/session-revocation.ts";
import {
  backgroundPolicy,
  confirmHeldSettings,
  heldSettings,
} from "../src/lib/agent/restored-policy.ts";
import { findAgentToken, newAgentToken } from "../src/lib/mcp-server/tokens.ts";
import {
  auditEncryptedStorage,
  reencryptStorage,
  SECRET_COLUMNS,
} from "../src/lib/security/reencrypt.ts";
import { legacyKey, openSecret, sealSecret, secretsKey } from "../src/lib/security/secret-box.ts";

const MAGIC = Buffer.from("APERTURE-RECOVERY-TEST-v1\0");
const MAX_ARCHIVE = 32 * 1024 * 1024;
const MIGRATIONS = new URL("../migrations/", import.meta.url);
const id = (name) => {
  assert.match(name, /^[a-z_][a-z0-9_]*$/);
  return '"' + name + '"';
};

// Bounded, authenticated archive wrapper for fixtures, not an operational format.
// Never write the plaintext archive or its encryption keys to disk.
export function sealArchive(bytes, key) {
  assert(Buffer.isBuffer(key) && key.length === 32);
  assert(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MAX_ARCHIVE);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(MAGIC);
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), ciphertext]);
}
export function openArchive(bytes, key) {
  assert(Buffer.isBuffer(key) && key.length === 32);
  const offset = MAGIC.length + 28;
  assert(Buffer.isBuffer(bytes) && bytes.length > offset && bytes.length <= offset + MAX_ARCHIVE);
  assert(bytes.subarray(0, MAGIC.length).equals(MAGIC));
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    bytes.subarray(MAGIC.length, MAGIC.length + 12),
  );
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(bytes.subarray(MAGIC.length + 12, offset));
  // Do not return any plaintext unless the whole archive authenticates.
  return Buffer.concat([decipher.update(bytes.subarray(offset)), decipher.final()]);
}

export function recoveryTarget(env) {
  const url = new URL(env.APERTURE_RECOVERY_TEST_DATABASE_URL ?? "postgresql://invalid");
  assert(
    ["postgresql:", "postgres:"].includes(url.protocol) &&
      url.hostname === "127.0.0.1" &&
      url.port === "5432" &&
      url.pathname === "/aperture_recovery_test" &&
      url.username === "aperture_test" &&
      url.password === "local_ci_only" &&
      !url.search &&
      !url.hash,
    "Recovery requires the dedicated disposable loopback database and fixture credentials",
  );
  const container = env.APERTURE_RECOVERY_TEST_CONTAINER_ID;
  assert.match(
    container ?? "",
    /^[a-f0-9]{64}$/,
    "Recovery requires the dedicated CI service container",
  );
  return { url, container };
}

async function applyMigrations(db) {
  const files = (await readdir(MIGRATIONS)).filter((f) => f.endsWith(".sql")).sort();
  await db.exec("create table _migrations(name text primary key)");
  for (const file of files) {
    await db.exec("begin");
    try {
      await db.exec(await readFile(new URL(file, MIGRATIONS), "utf8"));
      await db.query("insert into _migrations(name) values ($1)", [file]);
      await db.exec("commit");
    } catch (error) {
      await db.exec("rollback");
      throw new Error("Migration failed: " + file, { cause: error });
    }
  }
  return files;
}
const queryFor = (db) => async (sql, params) => (await db.query(sql, params)).rows;
const scalar = async (db, sql, params = []) =>
  Object.values((await db.query(sql, params)).rows[0])[0];

async function seedOwner(db, owner, keyset) {
  const seal = (text) => sealSecret(text, keyset);
  const project = "project-" + owner;
  const files = JSON.stringify({ "private.txt": owner + " file body" });
  const notes = JSON.stringify([
    { id: "note-" + owner, kind: "Decision", text: owner + " note", enabled: true },
  ]);
  await db.query(
    'insert into "user" ("id","name","email","emailVerified") values ($1,$1,$2,true)',
    [owner, owner + "@example.test"],
  );
  // Every kind of credential a snapshot can bring back after it was revoked.
  await db.query(
    "insert into user_settings(user_id,grok_key,github_token,github_login,mcp_json) values ($1,$2,$3,'fixture-login',$4)",
    [owner, seal(owner + " credential"), seal(owner + " github"), seal(owner + " mcp")],
  );
  await db.query(
    "insert into user_agents(id,user_id,name,kind,endpoint,token_enc) values ($1,$2,'Agent','acp','https://agent.example.test',$3)",
    ["agent-" + owner, owner, seal(owner + " agent")],
  );
  await db.query(
    `insert into "account" ("id","accountId","providerId","userId","accessToken","refreshToken","idToken","password","updatedAt")
     values ($1,$2,'grok-google',$2,'access','refresh','identity',null,now()),($3,$2,'credential',$2,null,null,null,'fixture-hash',now())`,
    ["oauth-" + owner, owner, "password-" + owner],
  );
  await db.query("insert into user_projects(id,user_id,name) values ($1,$2,$3)", [
    project,
    owner,
    seal("Same project"),
  ]);
  await db.query(
    "insert into project_workspaces(project_id,user_id,files,revision) values ($1,$2,$3::jsonb,7)",
    [project, owner, JSON.stringify({ _sealed: seal(files) })],
  );
  await db.query(
    "insert into project_agent_memory(user_id,project_id,sealed_notes,revision,retrieval_stats) values ($1,$2,$3,5,$4::jsonb)",
    [
      owner,
      project,
      seal(notes),
      JSON.stringify({
        ["note-" + owner]: { retrievals: 2, lastRetrievedAt: "2026-01-01T00:00:00Z" },
      }),
    ],
  );
  await db.query(
    "insert into project_autonomy_policies(user_id,project_id,mode) values ($1,$2,'autonomous')",
    [owner, project],
  );
  await db.query(
    "insert into project_execution_policies(user_id,project_id,allow_scripts,allow_external_network,allow_mcp,allow_background_jobs) values ($1,$2,false,false,false,true)",
    [owner, project],
  );
  await db.query(
    "insert into project_budgets(user_id,project_id,daily_tokens,used_tokens) values ($1,$2,12000,4500)",
    [owner, project],
  );
  await db.query(
    "insert into project_second_models(user_id,project_id,source) values ($1,$2,'openai')",
    [owner, project],
  );
  await db.query(
    "insert into project_schedules(id,user_id,project_id,instruction,every_minutes,next_run) values ($1,$2,$3,$4,15,now())",
    ["schedule-" + owner, owner, project, seal(owner + " task")],
  );
  await db.query(
    "insert into user_jobs(id,user_id,project_id,kind,instruction,status,payload,slot) values ($1,$2,$3,'composer',$4,'running',$5,0)",
    ["job-" + owner, owner, project, seal(owner + " instruction"), seal(owner + " payload")],
  );
  await db.query(
    'insert into "session" ("id","expiresAt","token","userId","updatedAt") values ($1,now()+interval \'1 day\',$2,$3,now())',
    ["session-" + owner, "fixture-session-" + owner, owner],
  );
  await db.query(
    "insert into agent_tokens(id,user_id,name,token_hash,hint) values ($1,$2,'Smoke',$3,'test')",
    ["token-" + owner, owner, createHash("sha256").update(owner).digest("hex")],
  );
  await db.query(
    "insert into sandbox_execution_approvals(id,user_id,project_id,script,script_sha256,workspace_sha256,hosts,expires_at) values ($1,$2,$3,'test','script','files',array['example.test'],now()+interval '1 day')",
    ["approval-" + owner, owner, project],
  );
  await db.query("insert into rate_limit_counts(key,window_start,hits) values ($1,1,1)", [
    "save:" + owner,
  ]);
}
async function authorizedPurge(db, writer, owner) {
  const primary = { query: queryFor(db) };
  await withBillingOperation(primary, owner, "delete", (operation) =>
    journaledAccountDeletion(primary, writer, owner, operation, async () => {}),
  );
}
async function tombstones(db) {
  return (
    await db.query(
      "select encode(owner_hash,'hex') as hash from account_deletion_fences order by hash",
    )
  ).rows.map((r) => r.hash);
}

async function tableSnapshot(db) {
  const tables = (
    await db.query("select tablename from pg_tables where schemaname='public' order by tablename")
  ).rows;
  const result = {};
  for (const { tablename } of tables) {
    const rows = (
      await db.query(
        `select to_jsonb(t)::text as row from public.${id(tablename)} t order by to_jsonb(t)::text`,
      )
    ).rows;
    result[tablename] = {
      count: rows.length,
      digest: createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
    };
  }
  return result;
}

async function owners(db) {
  const tables = (
    await db.query(
      "select table_name from information_schema.columns where table_schema='public' and column_name='user_id' order by table_name",
    )
  ).rows;
  const queries = [
    'select "id" as owner from "user"',
    "select substr(key,strpos(key,':')+1) as owner from rate_limit_counts where strpos(key,':')>0",
    ...tables.map(({ table_name }) => `select user_id as owner from public.${id(table_name)}`),
  ];
  return (
    await db.query(
      `select distinct owner,encode(aperture_owner_hash(owner),'hex') as hash from (${queries.join(" union all ")}) as owners where owner is not null`,
    )
  ).rows;
}

async function verifySurvivor(db, owner, keys) {
  const project = "project-" + owner;
  const [row] = (
    await db.query(
      `select p.name,w.files,w.revision,m.sealed_notes,m.revision as memory_revision,
      b.used_tokens,b.daily_tokens,ep.allow_scripts,ap.mode,sm.source
    from user_projects p join project_workspaces w on w.project_id=p.id and w.user_id=p.user_id
    join project_agent_memory m on m.project_id=p.id and m.user_id=p.user_id
    join project_budgets b on b.project_id=p.id and b.user_id=p.user_id
    join user_settings s on s.user_id=p.user_id
    join project_execution_policies ep on ep.project_id=p.id and ep.user_id=p.user_id
    join project_autonomy_policies ap on ap.project_id=p.id and ap.user_id=p.user_id
    join project_second_models sm on sm.project_id=p.id and sm.user_id=p.user_id
    where p.id=$1 and p.user_id=$2`,
      [project, owner],
    )
  ).rows;
  assert.equal(openSecret(row.name, keys), "Same project");
  assert.deepEqual(JSON.parse(openSecret(row.files._sealed, keys)), {
    "private.txt": owner + " file body",
  });
  assert.equal(JSON.parse(openSecret(row.sealed_notes, keys))[0].text, owner + " note");
  assert.equal(Number(row.revision), 7);
  assert.equal(Number(row.memory_revision), 5);
  assert.equal(Number(row.used_tokens), 4500);
  assert.equal(row.daily_tokens, 12000);
  assert.equal(row.allow_scripts, false);
  assert.equal(row.mode, "autonomous");
  assert.equal(row.source, "openai");
  assert.equal(
    Number(
      await scalar(
        db,
        "select count(*) from project_workspaces where project_id=$1 and user_id<>$2",
        [project, owner],
      ),
    ),
    0,
  );
}

async function verifyQuarantine(db, keys, ledger) {
  assert.deepEqual(await tombstones(db), ledger);
  assert(!(await owners(db)).some(({ hash }) => ledger.includes(hash)));
  for (const owner of [
    "deleted-before",
    "deleted-after",
    "created-deleted-after",
    "operator-repair",
  ]) {
    assert.equal(await scalar(db, "select aperture_account_deleted($1)", [owner]), true);
    await assert.rejects(db.query("insert into user_settings(user_id) values ($1)", [owner]), {
      code: "PFD01",
    });
  }
  for (const table of [
    '"session"',
    '"verification"',
    "sandbox_execution_approvals",
    "agent_tokens",
  ])
    assert.equal(Number(await scalar(db, "select count(*) from " + table)), 0);
  assert.equal(
    Number(
      await scalar(
        db,
        "select count(*) from user_jobs where status in ('queued','running','paused')",
      ),
    ),
    0,
  );
  assert.equal(Number(await scalar(db, "select count(*) from project_schedules where enabled")), 0);
  assert.equal(
    Number(
      await scalar(
        db,
        "select count(*) from user_jobs where id in ('job-survivor-a','job-survivor-b','recovery-queued','recovery-paused') and status='stopped'",
      ),
    ),
    4,
  );
  assert.equal(
    Number(await scalar(db, "select count(*) from user_job_events where event='stopped'")),
    4,
  );
  const [completed] = (
    await db.query(
      "select status,result_text,result_memory_receipt from user_jobs where id='completed-fixture'",
    )
  ).rows;
  assert.equal(completed.status, "done");
  assert.equal(openSecret(completed.result_text, keys), "completed output");
  assert.deepEqual(JSON.parse(openSecret(completed.result_memory_receipt, keys)), {
    projectId: "project-survivor-a",
    selected: [],
  });
  assert.equal(
    await scalar(db, "select billing_operation_id from user_settings where user_id='survivor-a'"),
    "unresolved-checkout",
  );
  assert.equal(
    await scalar(
      db,
      "select aperture_claim_billing_operation('survivor-a','another-checkout','checkout')",
    ),
    false,
  );
  for (const owner of ["survivor-a", "survivor-b"]) await verifySurvivor(db, owner, keys);
  await verifyCredentialsRevoked(db);
  await verifyProjectsHeld(db);
}

/** Restored settings are kept as they were, and do not apply until each owner
 * confirms their own. */
async function verifyProjectsHeld(db) {
  const sql = { query: queryFor(db) };
  const applies = async (owner) => (await backgroundPolicy(sql, owner, "project-" + owner)).mode;
  await db.exec("begin");
  try {
    for (const owner of ["survivor-a", "survivor-b"]) {
      assert.equal(await applies(owner), "manual");
      const { projects } = await heldSettings(sql, owner);
      assert.deepEqual(
        projects.map((p) => [p.id, p.mode, p.allowScripts, p.dailyTokens]),
        [["project-" + owner, "autonomous", false, 12000]],
      );
    }
    const [mine] = (await heldSettings(sql, "survivor-a")).projects;
    assert.equal(await confirmHeldSettings(sql, "survivor-b", mine.id, mine.version), false);
    assert.equal(await confirmHeldSettings(sql, "survivor-a", mine.id, mine.version), true);
    assert.equal(await applies("survivor-a"), "autonomous");
    assert.equal(await applies("survivor-b"), "manual");
  } finally {
    await db.exec("rollback");
  }
}

/** Nothing the snapshot authorized still works, and putting the old rows back
 * (a second import, a late writer) does not bring it back either. The people
 * and their linked sign-ins stay, so they can sign in again. */
async function verifyCredentialsRevoked(db) {
  const [settings] = (
    await db.query("select * from user_settings where user_id='survivor-a' limit 1")
  ).rows;
  for (const { table, column } of SECRET_COLUMNS)
    if (table === "user_settings") assert.equal(settings[column], null, column);
  assert.equal(settings.github_login, null);
  assert.equal(
    Number(await scalar(db, "select count(*) from user_agents where token_enc is not null")),
    0,
  );
  assert.equal(Number(await scalar(db, "select count(*) from user_agents")), 2);
  assert.deepEqual(
    (
      await db.query(
        'select "providerId","accessToken","refreshToken","idToken","password" from "account" where "userId"=\'survivor-a\' order by "providerId"',
      )
    ).rows,
    ["credential", "grok-google"].map((providerId) => ({
      providerId,
      accessToken: null,
      refreshToken: null,
      idToken: null,
      password: null,
    })),
  );

  const sql = { query: queryFor(db) };
  const session = { id: "session-late", userId: "survivor-a" };
  const token = newAgentToken();
  await db.exec("begin");
  try {
    for (const [issued, live] of [
      ["now()-interval '1 day'", false],
      ["now()+interval '1 second'", true],
    ]) {
      await db.query(
        `insert into "session" ("id","expiresAt","token","userId","createdAt","updatedAt") values ($1,now()+interval '1 day',$1,$2,${issued},now())`,
        [session.id, session.userId],
      );
      await db.query(
        `insert into agent_tokens(id,user_id,name,token_hash,hint,created_at) values ('late','survivor-a','Late',$1,'hint',${issued})`,
        [token.hash],
      );
      assert.equal(await sessionIsLive(sql, session), live, "session issued " + issued);
      assert.equal((await findAgentToken(sql, token.token)) !== null, live, "token " + issued);
      await db.query('delete from "session"');
      await db.query("delete from agent_tokens");
    }
  } finally {
    await db.exec("rollback");
  }
}

/**
 * Driver contract: create() opens an empty database; export() yields its backup;
 * restore(bytes) opens a distinct database; destroy() closes and removes it.
 * No dependency on a live app or actual accounts. All checks run identically
 * in PGlite and the PostgreSQL 16 custom-format dump/restore CI driver.
 */
export async function rehearseRecovery(driver) {
  const archiveKey = randomBytes(32);
  const legacy = legacyKey(randomBytes(32).toString("hex"));
  const previous = secretsKey(randomBytes(32).toString("hex"));
  const current = secretsKey(randomBytes(32).toString("hex"));
  const old = { legacy, current: previous, previous: null };
  const both = { legacy, current, previous };
  const currentOnly = {
    legacy: legacyKey(randomBytes(32).toString("hex")),
    current,
    previous: null,
  };
  const dbs = new Set();
  async function create() {
    const db = await driver.create();
    dbs.add(db);
    return db;
  }
  async function destroy(db) {
    await driver.destroy(db);
    dbs.delete(db);
  }
  async function restored(archive) {
    const db = await driver.restore(openArchive(archive, archiveKey));
    dbs.add(db);
    return db;
  }
  try {
    driver.log?.("Building synthetic source and applying ordered migrations.");
    const source = await create();
    const files = await applyMigrations(source);
    // A separate database (not part of the primary archive) retains authorizations.
    const journalDb = await create();
    await journalDb.exec(
      await readFile(new URL("../ops/deletion-ledger.sql", import.meta.url), "utf8"),
    );
    const ledgerId = await scalar(
      journalDb,
      "select ledger_id::text from aperture_deletion_journal.state",
    );
    const journalSql = { query: queryFor(journalDb) };
    const writer = remoteDeletionJournal(journalSql, ledgerId, 0n);
    await source.query(
      "insert into account_deletion_journal_binding(ledger_id,high_water) values ($1,0)",
      [ledgerId],
    );
    await seedOwner(source, "survivor-a", old);
    await seedOwner(source, "survivor-b", { legacy, current: null, previous: null });
    // Cover every active status and preserve a completed result and its receipt.
    for (const [status, slot] of [
      ["queued", 1],
      ["paused", 2],
    ]) {
      await source.query(
        "insert into user_jobs(id,user_id,project_id,kind,instruction,status,slot) values ($1,'survivor-a','project-survivor-a','composer',$2,$3,$4)",
        ["recovery-" + status, sealSecret("fixture " + status, old), status, slot],
      );
    }
    await source.query(
      "insert into user_jobs(id,user_id,project_id,kind,instruction,status,result_text,result_memory_receipt) values ('completed-fixture','survivor-a','project-survivor-a','composer',$1,'done',$2,$3)",
      [
        sealSecret("finished fixture", old),
        sealSecret("completed output", old),
        sealSecret(JSON.stringify({ projectId: "project-survivor-a", selected: [] }), old),
      ],
    );
    await source.query(
      'insert into "verification" ("id","identifier","value","expiresAt","updatedAt") values ($1,$2,$3,now()+interval \'1 day\',now())',
      ["fixture-verification", "survivor-a@example.test", "test-verification"],
    );
    // Exercise the real operator gate on this disposable primary, before backup.
    await seedOwner(source, "operator-repair", old);
    const repairTarget = { ownerId: "operator-repair", operationId: "fixture-repair" };
    await source.query("select aperture_claim_billing_operation($1,$2,'delete')", [
      repairTarget.ownerId,
      repairTarget.operationId,
    ]);
    await source.query("select * from aperture_prepare_claimed_account_deletion($1,$2)", [
      repairTarget.ownerId,
      repairTarget.operationId,
    ]);
    const sourceSql = { query: queryFor(source) };
    const interrupted = await sampleDeletionRecovery(sourceSql, journalSql, ledgerId, "0", 300);
    assert.equal(interrupted.report.counts.awaitingIndependentAppend, 1);
    assert.equal(await planPreparedDeletion(sourceSql, interrupted, repairTarget), "eligible");
    await assert.rejects(
      completePreparedDeletion(sourceSql, writer, interrupted, repairTarget, {
        settled: false,
        operationId: repairTarget.operationId,
      }),
      /confirmation required/,
    );
    assert.equal(
      await completePreparedDeletion(sourceSql, writer, interrupted, repairTarget, {
        settled: true,
        operationId: repairTarget.operationId,
      }),
      "completed",
    );
    const repaired = await sampleDeletionRecovery(sourceSql, journalSql, ledgerId, "1", 300);
    assert.equal(
      await planPreparedDeletion(sourceSql, repaired, repairTarget),
      "already-completed",
    );
    driver.log?.("Operator monitor and single prepared-claim reconciliation passed.");
    await seedOwner(source, "deleted-before", old);
    await seedOwner(source, "deleted-after", old);
    assert.equal(
      await scalar(
        source,
        "select aperture_claim_billing_operation('survivor-a','unresolved-checkout','checkout')",
      ),
      true,
    );
    await authorizedPurge(source, writer, "deleted-before");
    const expected = await tableSnapshot(source);
    const archive = sealArchive(await driver.export(source), archiveKey);
    assert.throws(() => openArchive(archive, randomBytes(32)));
    const tampered = Buffer.from(archive);
    tampered[tampered.length - 1] ^= 1;
    assert.throws(() => openArchive(tampered, archiveKey));
    // Simulate deletions AFTER the recovery point, including an identity
    // whose entire lifetime is after it. The append-only journal has its own
    // independent disposable database, which is NOT included in either backup.
    await authorizedPurge(source, writer, "deleted-after");
    await seedOwner(source, "created-deleted-after", old);
    await authorizedPurge(source, writer, "created-deleted-after");
    // A trusted checkpoint is retained outside the lost source (fixture only).
    const minimum = (await writer.probe()).toString();
    assert.equal(minimum, "4");
    const beforeLoss = await readDeletionJournalSnapshot(journalSql, ledgerId, minimum);
    assert.deepEqual([...beforeLoss.hashes].sort(), await tombstones(source));
    await destroy(source);
    const checkpoint = await readDeletionJournalSnapshot(journalSql, ledgerId, minimum);
    assert.deepEqual(checkpoint, beforeLoss);
    const ledger = [...checkpoint.hashes].sort();
    driver.log?.(
      "Source removed; independent journal database retained its verified deletion prefix.",
    );

    const recovery = await restored(archive);
    assert.deepEqual(await tableSnapshot(recovery), expected);
    const recoverySql = { query: queryFor(recovery) };
    const mismatch = await sampleDeletionRecovery(recoverySql, journalSql, ledgerId, minimum, 300);
    assert.equal(mismatch.report.integrityBlocked, true);
    assert.equal(mismatch.report.counts.journalMissingPrimaryFence, 2);

    assert.deepEqual(
      (await recovery.query("select name from _migrations order by name")).rows.map((r) => r.name),
      files,
    );
    assert.equal(await scalar(recovery, "select aperture_account_deleted('deleted-before')"), true);
    assert.equal(await scalar(recovery, "select aperture_account_deleted('deleted-after')"), false);
    assert.equal(
      Number(await scalar(recovery, 'select count(*) from "user" where "id"=\'deleted-after\'')),
      1,
    );
    assert.equal(
      (await auditEncryptedStorage(queryFor(recovery), currentOnly)).retirementBlocked,
      true,
    );
    const initial = await auditEncryptedStorage(queryFor(recovery), both);
    assert(initial.retirementBlocked);
    assert(Object.values(initial.fields).some((field) => field.old > 0));
    assert(Object.values(initial.fields).every((field) => field.unreadable === 0));
    driver.log?.("All table rows and migration ledger restored; old-key dependency detected.");

    // The same isolated recovery replay library used by the operator CLI.
    // The disposable driver creates and owns every target; it never connects
    // to application databases. The PostgreSQL driver independently exercises
    // the stricter online isolation guard with dedicated roles and connections.
    const replayOptions = {
      ledgerId,
      exactHead: checkpoint.head,
      recoveryId: randomUUID(),
      expectedMigrations: files,
      assertIsolated: async () => {
        assert(dbs.has(recovery) && !dbs.has(source));
      },
    };
    const confirmation = {
      exactHead: checkpoint.head,
      isolationAndExternalReview: true,
      passwords: "keep",
    };
    const plan = await inspectIsolatedRestore(recoverySql, journalSql, replayOptions);
    assert.equal(plan.status, "replay-required");
    assert.equal(plan.counts.missingFences, 2);
    assert.equal(plan.counts.restoredAuthorizedOwners, 1);
    assert.equal(plan.trafficAuthorized, false);
    assert.equal(plan.credentialsRevoked, false);
    // Three owners, "deleted-after" among them: settings and agent, OAuth, password.
    assert.equal(plan.counts.storedCredentials, 6);
    assert.equal(plan.counts.oauthTokens, 3);
    assert.equal(plan.counts.passwordSignIns, 3);
    assert.equal(plan.counts.heldProjects, 0);
    assert.deepEqual(await tableSnapshot(recovery), expected);
    await assert.rejects(
      inspectIsolatedRestore(recoverySql, journalSql, {
        ...replayOptions,
        exactHead: "3",
      }),
      /head changed/,
    );
    await assert.rejects(
      replayIsolatedRestore(recoverySql, journalSql, replayOptions, {
        ...confirmation,
        isolationAndExternalReview: false,
      }),
      /approval required/,
    );
    await assert.rejects(
      inspectIsolatedRestore(recoverySql, journalSql, {
        ...replayOptions,
        expectedMigrations: files.slice(0, -1),
      }),
      /migration ledger differs/,
    );

    // A snapshot with password sign-ins needs a decision about them first.
    await assert.rejects(
      replayIsolatedRestore(recoverySql, journalSql, replayOptions, {
        ...confirmation,
        passwords: undefined,
      }),
      /keep or revoke/,
    );
    assert.deepEqual(await tableSnapshot(recovery), expected);

    // A local fence absent from the independent journal is not authorization.
    const stray = createHash("sha256").update("fixture-unjournaled").digest("hex");
    await recovery.query(
      "insert into account_deletion_fences(owner_hash) values(decode($1,'hex'))",
      [stray],
    );
    const blocked = await inspectIsolatedRestore(recoverySql, journalSql, replayOptions);
    assert.equal(blocked.status, "blocked");
    assert.equal(blocked.counts.localFencesWithoutAuthorization, 1);
    const blockedState = await tableSnapshot(recovery);
    await assert.rejects(
      replayIsolatedRestore(recoverySql, journalSql, replayOptions, confirmation),
      /integrity checks/,
    );
    assert.deepEqual(await tableSnapshot(recovery), blockedState);
    // Remove only our synthetic injected test fence, never a real fence.
    await recovery.query("delete from account_deletion_fences where owner_hash=decode($1,'hex')", [
      stray,
    ]);

    // Simulate loss of isolation just before commit; all local mutations must
    // roll back, including fences, binding, jobs and credential removal.
    let isolationChecks = 0;
    const failing = {
      ...replayOptions,
      assertIsolated: async () => {
        if (++isolationChecks === 3) throw new Error("fixture isolation lost");
      },
    };
    await assert.rejects(
      replayIsolatedRestore(recoverySql, journalSql, failing, confirmation),
      /isolation lost/,
    );
    assert.deepEqual(await tableSnapshot(recovery), expected);

    // A newly observed journal append during replay invalidates the exact
    // approved checkpoint, even if all primary operations otherwise succeeded.
    let reads = 0;
    const advancingJournal = {
      query: async (text, args) => {
        const rows = await journalSql.query(text, args);
        if (text.includes("from aperture_deletion_journal.state") && ++reads === 2)
          return [{ ...rows[0], head: (BigInt(checkpoint.head) + 1n).toString() }];
        if (
          reads === 2 &&
          text.includes("from aperture_deletion_journal.authorizations") &&
          args[0] === checkpoint.head
        )
          return [{ sequence: (BigInt(checkpoint.head) + 1n).toString(), hash: stray }];
        return rows;
      },
    };
    await assert.rejects(
      replayIsolatedRestore(recoverySql, advancingJournal, replayOptions, confirmation),
      /head changed/,
    );
    assert.deepEqual(await tableSnapshot(recovery), expected);
    // Simulate an unhandled owned table; the postcondition must roll back
    // instead of reporting success with residual authorized-deletion data.
    await recovery.exec("create table recovery_fixture_orphan(user_id text not null)");
    await recovery.query("insert into recovery_fixture_orphan(user_id) values ('deleted-after')");
    const orphaned = await tableSnapshot(recovery);
    await assert.rejects(
      replayIsolatedRestore(recoverySql, journalSql, replayOptions, confirmation),
      /postconditions failed/,
    );
    assert.deepEqual(await tableSnapshot(recovery), orphaned);
    await recovery.exec("drop table recovery_fixture_orphan");

    // Before the replay the snapshot's own session and token would be accepted.
    const restoredSession = { id: "session-survivor-a", userId: "survivor-a" };
    assert.equal(await sessionIsLive(recoverySql, restoredSession), true);

    const lastEvent = Number(await scalar(recovery, "select max(id) from user_job_events"));
    const replayReport = await replayIsolatedRestore(
      recoverySql,
      journalSql,
      replayOptions,
      confirmation,
    );
    assert.equal(replayReport.status, "database-quarantined");
    assert.equal(replayReport.trafficAuthorized, false);
    assert.equal(replayReport.counts.unresolvedBilling, 1);
    assert.equal(replayReport.counts.missingFences, 0);
    assert.equal(replayReport.counts.restoredAuthorizedOwners, 0);
    assert(Number(await scalar(recovery, "select max(id) from user_job_events")) > lastEvent);
    assert.equal(replayReport.credentialsRevoked, true);
    assert.equal(replayReport.counts.heldProjects, 2);
    assert.equal(replayReport.counts.storedCredentials, 0);
    assert.equal(replayReport.counts.oauthTokens, 0);
    assert.equal(replayReport.counts.passwordSignIns, 2);
    assert.equal(await sessionIsLive(recoverySql, restoredSession), false);
    // The stricter password decision may follow, and changes nothing else.
    const strict = { ...confirmation, passwords: "revoke" };
    const revokedReport = await replayIsolatedRestore(
      recoverySql,
      journalSql,
      replayOptions,
      strict,
    );
    assert.deepEqual(revokedReport, {
      ...replayReport,
      counts: { ...replayReport.counts, passwordSignIns: 0 },
    });
    const replayed = await tableSnapshot(recovery);
    assert.deepEqual(
      await replayIsolatedRestore(recoverySql, journalSql, replayOptions, strict),
      revokedReport,
    );
    // Another recovery of the same rows is not covered by this one.
    const nextRecovery = await inspectIsolatedRestore(recoverySql, journalSql, {
      ...replayOptions,
      recoveryId: randomUUID(),
    });
    assert.equal(nextRecovery.status, "replay-required");
    assert.equal(nextRecovery.credentialsRevoked, false);
    assert.deepEqual(await tableSnapshot(recovery), replayed);
    const reconciled = await sampleDeletionRecovery(
      recoverySql,
      journalSql,
      ledgerId,
      minimum,
      300,
    );
    assert.equal(reconciled.report.healthy, true);
    await verifyQuarantine(recovery, both, ledger);
    driver.log?.(
      "Later deletions replayed, stale work and credentials quarantined, billing claim preserved.",
    );

    const rotation = await reencryptStorage(queryFor(recovery), both);
    assert(rotation.changed > 0);
    assert.equal(rotation.conflicted, 0);
    assert.equal(rotation.unreadable, 0);
    assert.equal(
      (await auditEncryptedStorage(queryFor(recovery), currentOnly)).retirementBlocked,
      false,
    );
    const rotated = await tableSnapshot(recovery);
    const newArchive = sealArchive(await driver.export(recovery), archiveKey);
    await destroy(recovery);
    const recoveredAgain = await restored(newArchive);
    assert.deepEqual(await tableSnapshot(recoveredAgain), rotated);
    assert.equal(
      (await auditEncryptedStorage(queryFor(recoveredAgain), currentOnly)).retirementBlocked,
      false,
    );
    await verifyQuarantine(recoveredAgain, currentOnly, ledger);
    driver.log?.("Re-keyed archive independently restored and audited with the current key only.");
  } finally {
    // Attempt every cleanup even when one database failed to close.
    const cleanup = await Promise.allSettled([...dbs].map((db) => driver.destroy(db)));
    assert(
      cleanup.every((result) => result.status === "fulfilled"),
      "Disposable recovery cleanup failed",
    );
  }
}
