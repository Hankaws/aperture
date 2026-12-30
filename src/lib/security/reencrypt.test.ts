import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  auditEncryptedStorage,
  CONTENT_COLUMNS,
  reencryptStorage,
  reencryptSecrets,
  SECRET_COLUMNS,
  type Query,
} from "./reencrypt.ts";
import { legacyKey, openSecret, sealSecret, sealedLast4, secretsKey } from "./secret-box.ts";

const legacy = legacyKey("fixture-sign-in-secret");
const current = secretsKey("a-secrets-key-of-at-least-thirty-two-characters");
const previous = secretsKey("the-previous-secrets-key-also-thirty-two-plus-chars");
const keys = { legacy, current, previous };
const v1 = (plain: string) => sealSecret(plain, { legacy, current: null, previous: null });

// One database for the file: starting PGLite is most of the test's time.
let shared: Promise<{ pg: PGlite; query: Query }> | null = null;
function database() {
  shared ??= open();
  return shared;
}

async function open() {
  const pg = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    await pg.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  const query: Query = async (text, params) =>
    (await pg.query<Record<string, unknown>>(text, params)).rows;
  return { pg, query };
}

test("every saved secret moves under the secrets key; the unreadable one is left and counted", async () => {
  const { query } = await database();
  await query(
    `insert into user_settings (user_id, plan, usage_month, grok_key, openai_key, anthropic_key, gemini_key, deepseek_key, custom_key, github_token, mcp_json)
     values ($1, 'hobby', '2026-10', $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      "user-a",
      v1("xai-grok-key-0001"),
      "sk-plaintext-from-before-encryption",
      v1("sk-ant-anthropic-0003"),
      sealSecret("AIza-gemini-0004", { legacy, current: previous, previous: null }),
      sealSecret("sk-deepseek-0005", { legacy, current, previous: null }),
      v1("custom-token-ending-in:ab:"),
      v1("ghp_github_token_0007"),
      v1(
        JSON.stringify([
          { id: "m1", name: "linear", url: "https://mcp.linear.app/mcp", token: "lin_0008" },
        ]),
      ),
    ],
  );
  const lost = sealSecret("sk-written-under-another-secret", {
    legacy: legacyKey("some-other-secret"),
    current: null,
    previous: null,
  });
  await query(
    `insert into user_settings (user_id, plan, usage_month, openai_key) values ('user-b', 'hobby', '2026-10', $1)`,
    [lost],
  );
  await query(
    `insert into user_agents (id, user_id, name, kind, endpoint, token_enc) values ('agent-1', 'user-a', 'Claude', 'acp', 'https://agent.example', $1)`,
    [v1("agent-token-0009")],
  );

  const first = await reencryptSecrets(query, keys);
  assert.deepEqual(first, { changed: 8, unreadable: 1 });

  const onlyCurrent = { legacy: legacyKey("a-rotated-sign-in-secret"), current, previous: null };
  const [a] = await query(`select * from user_settings where user_id = 'user-a'`, []);
  const [agent] = await query(`select token_enc from user_agents where id = 'agent-1'`, []);
  const read = (v: unknown) => openSecret(String(v), onlyCurrent);
  assert.equal(read(a!.grok_key), "xai-grok-key-0001");
  assert.equal(read(a!.openai_key), "sk-plaintext-from-before-encryption");
  assert.equal(read(a!.anthropic_key), "sk-ant-anthropic-0003");
  assert.equal(read(a!.gemini_key), "AIza-gemini-0004");
  assert.equal(read(a!.deepseek_key), "sk-deepseek-0005");
  assert.equal(read(a!.custom_key), "custom-token-ending-in:ab:");
  assert.equal(read(a!.github_token), "ghp_github_token_0007");
  assert.match(String(read(a!.mcp_json)), /lin_0008/);
  assert.equal(read(agent!.token_enc), "agent-token-0009");
  const [b] = await query(`select openai_key from user_settings where user_id = 'user-b'`, []);
  assert.equal(b!.openai_key, lost);

  assert.deepEqual(await reencryptSecrets(query, keys), { changed: 0, unreadable: 1 });
});

test("a value changed between the sweep's read and its write keeps the change", async () => {
  const { pg, query } = await database();
  await query(
    `insert into user_settings (user_id, plan, usage_month, grok_key) values ('user-c', 'hobby', '2026-10', $1)`,
    [v1("xai-old-key")],
  );
  const saved = sealSecret("xai-new-key-the-user-just-saved", { legacy, current, previous: null });
  // The user saves a new key right after the sweep reads the row.
  const racing: Query = async (text, params) => {
    const rows = await query(text, params);
    if (text.startsWith("select") && text.includes("grok_key") && rows.length > 0) {
      await query(`update user_settings set grok_key = $1 where user_id = 'user-c'`, [saved]);
    }
    return rows;
  };
  // user-b's unreadable openai_key from the first test is still counted.
  assert.deepEqual(await reencryptSecrets(racing, keys), { changed: 0, unreadable: 1 });
  const [row] = await query(`select grok_key from user_settings where user_id = 'user-c'`, []);
  assert.equal(row!.grok_key, saved);
  await pg.close();
});

test("the sweep covers every encrypted column the schema has", () => {
  const covered = new Set(SECRET_COLUMNS.map((c) => `${c.table}.${c.column}`));
  for (const name of [
    "grok_key",
    "openai_key",
    "anthropic_key",
    "gemini_key",
    "deepseek_key",
    "custom_key",
    "github_token",
    "mcp_json",
  ]) {
    assert.ok(covered.has(`user_settings.${name}`), name);
  }
  assert.ok(covered.has("user_agents.token_enc"));
  assert.ok(covered.has("hosted_check_repos.hook_secret"));
});

test("contents that show how they end are sealed again without it, once, and keys keep theirs", async () => {
  const { pg, query } = await open();
  try {
    await query("insert into user_projects(id,user_id,name) values ('p1','a',$1),('p2','a',$2)", [
      sealSecret("Shop", keys),
      sealSecret("Blog", keys, ""),
    ]);
    const key = sealSecret("sk-openai-0002", keys);
    await query("insert into user_settings (user_id,openai_key,mcp_json) values ('a',$1,$2)", [
      key,
      sealSecret('[{"token":"t"}]', keys),
    ]);
    const again = { changed: 2, unreadable: 0, conflicted: 0 };
    assert.deepEqual(await reencryptStorage(query, keys), again);
    assert.deepEqual(await reencryptStorage(query, keys), { ...again, changed: 0 });
    const names = await query("select name from user_projects order by id", []);
    assert.deepEqual(
      names.map(({ name }) => [openSecret(String(name), keys), sealedLast4(String(name))]),
      [
        ["Shop", null],
        ["Blog", null],
      ],
    );
    const [saved] = await query("select openai_key, mcp_json from user_settings", []);
    assert.equal(saved!.openai_key, key);
    assert.equal(sealedLast4(String(saved!.mcp_json)), null);
  } finally {
    await pg.close();
  }
});

test("all content fields rotate in-place, including both workspace formats and composite keys", async () => {
  const { pg, query } = await open();
  const v2old = (value: string) => sealSecret(value, { legacy, current: previous, previous: null });
  const onlyCurrent = { legacy: legacyKey("new sign-in secret"), current, previous: null };
  const older = v2old("previous-key text");
  const old = v1("legacy text with : suffix");
  const files = JSON.stringify({ "app.ts": "const x = 'private';" });
  const wrapper = JSON.stringify({ _sealed: v2old(files) });
  const scalar = JSON.stringify(v1(files));
  const receipt = v2old('{"projectId":"pa","selected":[]}');
  const corruptCurrent = `aperture.v2:${current.kid}::invalid:invalid:invalid`;
  const lost = sealSecret("unrecoverable", { ...keys, current: secretsKey("unknown-key") });
  try {
    await query(
      "insert into user_workspaces(user_id,name,files,revision) values ('a',$1,$2::jsonb,7)",
      [old, wrapper],
    );
    await query(
      "insert into user_workspaces(user_id,name,files,revision) values ('b','legacy plain',$1::jsonb,9)",
      [files],
    );
    await query(
      "insert into user_projects(id,user_id,name) values ('pa','a',$1),('pa2','a',$2),('pb','b',$3)",
      [old, older, corruptCurrent],
    );
    await query(
      "insert into project_workspaces(project_id,user_id,files,revision) values ('pa','a',$1::jsonb,12),('pb','b',$2::jsonb,13)",
      [scalar, JSON.stringify({ _sealed: lost })],
    );
    await query(
      "insert into user_bots(id,user_id,name,repo,personality) values ('bot','a',$1,'owner/repo',$2)",
      [old, older],
    );
    await query(
      "insert into user_bot_chats(bot_id,user_id,entries,last_line,title) values ('bot','a',$1,$2,$3)",
      [old, older, old],
    );
    await query(
      "insert into user_bot_memory(id,user_id,bot_id,text) values ('note','a','bot',$1)",
      [old],
    );
    await query("insert into user_my_bot(user_id,name,mascot) values ('a',$1,'{}')", [older]);
    await query(
      "insert into user_jobs(id,user_id,project_id,kind,instruction,status,payload,result_text,result_edits,error,result_memory_receipt) values ('job','a','pa','composer',$1,'done',$2,$3,$4,$5,$6)",
      [older, old, older, old, older, receipt],
    );
    await query(
      "insert into user_job_steps(job_id,step,result) values ('job','model#1',$1),('job','model#2',$2)",
      [old, older],
    );
    await query(
      "insert into project_schedules(id,user_id,project_id,instruction,every_minutes,next_run) values ('s','a','pa',$1,15,now())",
      [old],
    );
    await query(
      "insert into project_agent_teams(id,user_id,project_id,definition,revision) values ('t','a','pa',$1,4)",
      [older],
    );
    await query(
      "insert into project_agent_memory(user_id,project_id,sealed_notes,revision,retrieval_stats) values ('a','pa',$1,5,'{\"n\":2}'),('a','pa2',$2,6,'{}'),('b','pb',$3,7,'{}')",
      [old, older, old],
    );

    // Force multiple keyset pages, and ensure an actual current-key save wins a race.
    for (let i = 0; i < 55; i++) {
      await query(
        "insert into user_bot_memory(id,user_id,bot_id,text) values ($1,'b','other',$2)",
        [`page-${String(i).padStart(3, "0")}`, older],
      );
    }
    const saved = sealSecret("new user notes", keys, "");
    let raced = false;
    const racing: Query = async (sql, params) => {
      const rows = await query(sql, params);
      if (
        !raced &&
        sql.startsWith("select") &&
        sql.includes("from project_agent_memory") &&
        rows.length
      ) {
        raced = true;
        await query(
          "update project_agent_memory set sealed_notes=$1,revision=revision+1 where user_id='a' and project_id='pa2'",
          [saved],
        );
      }
      return rows;
    };
    const before = await auditEncryptedStorage(query, keys);
    assert.equal(before.retirementBlocked, true);
    assert.equal(before.fields["user_projects.name"]!.unreadable, 1);
    assert.equal(before.fields["user_workspaces.files"]!.plaintext, 1);
    assert.equal(before.fields["project_workspaces.files"]!.unreadable, 1);
    assert.equal(before.fields["project_agent_memory.sealed_notes"]!.old, 3);
    const changed = await reencryptStorage(racing, keys);
    assert.equal(changed.unreadable, 1);
    assert.equal(changed.conflicted, 1);
    assert.equal(
      changed.changed,
      Object.values(before.fields).reduce((total, field) => total + field.old, 0) - 1,
    );

    const after = await auditEncryptedStorage(query, keys);
    assert.equal(after.retirementBlocked, true);
    assert.equal(
      Object.values(after.fields).reduce((total, field) => total + field.old, 0),
      0,
    );
    assert.equal(after.fields["user_projects.name"]!.unreadable, 1);
    assert.equal(after.fields["project_workspaces.files"]!.unreadable, 1);
    assert.equal(after.fields["user_workspaces.files"]!.plaintext, 1);
    assert.equal(after.fields["user_bot_memory.text"]!.current, 56);

    // Every inventory field has at least one real, decryptable fixture.
    for (const c of CONTENT_COLUMNS) {
      assert.ok(after.fields[`${c.table}.${c.column}`]!.current, `${c.table}.${c.column}`);
    }
    const [workspace] = await query(
      "select files,revision from user_workspaces where user_id='a'",
      [],
    );
    assert.equal(openSecret((workspace!.files as { _sealed: string })._sealed, onlyCurrent), files);
    assert.equal(Number(workspace!.revision), 7);
    const [project] = await query(
      "select files,revision from project_workspaces where project_id='pa'",
      [],
    );
    assert.equal(openSecret(String(project!.files), onlyCurrent), files);
    assert.equal(Number(project!.revision), 12);
    const [legacyWorkspace] = await query(
      "select name,files from user_workspaces where user_id='b'",
      [],
    );
    assert.equal(legacyWorkspace!.name, "legacy plain");
    assert.deepEqual(legacyWorkspace!.files, JSON.parse(files));
    const [memory] = await query(
      "select * from project_agent_memory where user_id='a' and project_id='pa'",
      [],
    );
    assert.equal(
      openSecret(String(memory!.sealed_notes), onlyCurrent),
      "legacy text with : suffix",
    );
    assert.equal(memory!.revision, 5);
    assert.deepEqual(memory!.retrieval_stats, { n: 2 });
    const [other] = await query(
      "select * from project_agent_memory where user_id='a' and project_id='pa2'",
      [],
    );
    assert.equal(other!.sealed_notes, saved);
    assert.equal(other!.revision, 7);
    const [job] = await query("select * from user_jobs where id='job'", []);
    assert.equal(
      openSecret(String(job!.result_memory_receipt), onlyCurrent),
      openSecret(receipt, keys),
    );
    assert.equal(job!.status, "done");
    assert.deepEqual(await reencryptStorage(query, keys), {
      changed: 0,
      unreadable: 1,
      conflicted: 0,
    });

    // Audit is read-only and refuses retirement until even current-tag corrupt boxes
    // are resolved. Old-key credentials and corrupt content are distinct counts.
    await query("update user_projects set name=$1 where id='pb'", [sealSecret("healthy", keys)]);
    await query("update project_workspaces set files=$1::jsonb where project_id='pb'", [
      JSON.stringify({ _sealed: sealSecret(files, keys) }),
    ]);
    // A nested envelope may be accepted by an older reader, but it is not
    // emitted by any current writer. It must never silently pass retirement.
    await query("update project_workspaces set files=$1::jsonb where project_id='pb'", [
      JSON.stringify(JSON.stringify({ _sealed: v2old(files) })),
    ]);
    assert.equal(
      (await auditEncryptedStorage(query, keys)).fields["project_workspaces.files"]!.unreadable,
      1,
    );
    await query("update project_workspaces set files=$1::jsonb where project_id='pb'", [
      JSON.stringify({
        _sealed: sealSecret(JSON.stringify({ _sealed: "actual project file contents" }), keys),
      }),
    ]);
    const auditOnly: Query = async (sql, params) => {
      assert.match(sql, /^select /);
      return query(sql, params);
    };
    const verified = await auditEncryptedStorage(auditOnly, onlyCurrent);
    assert.equal(verified.retirementBlocked, false);
    assert.equal(verified.fields["user_workspaces.name"]!.plaintext, 1);
    await query(
      "insert into user_settings (user_id,grok_key) values ('credential','plaintext')",
      [],
    );
    assert.equal((await auditEncryptedStorage(auditOnly, onlyCurrent)).retirementBlocked, true);
  } finally {
    await pg.close();
  }
});
