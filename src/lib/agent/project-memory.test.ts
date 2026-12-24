import { exportMemoryBackup, parseMemoryBackup, planMemoryImport } from "./memory-backup.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  readMemory,
  writeMemory,
  loadProjectContext,
  retrieveProjectMemory,
} from "./memory-store.server.ts";
import {
  activeContext,
  MAX_NOTES,
  memoryNotes,
  setMemoryArchived,
  withProjectContext,
  type MemoryNote,
} from "./project-memory.ts";
import type { Query } from "../jobs/retention.ts";

const note = (text: string, enabled = true): MemoryNote => ({
  id: crypto.randomUUID(),
  kind: "Decision",
  text,
  enabled,
});

test("only enabled notes reach the reference block, with no permissions or IDs", () => {
  const first = note("Use UTC.\nKeep offsets in the UI.");
  const hidden = note("Private draft", false);
  const block = activeContext([first, hidden]);
  assert.deepEqual(JSON.parse(block), [{ category: "Decision", note: first.text }]);
  assert.equal(withProjectContext("diff", activeContext([hidden])), "diff");
  assert.equal(withProjectContext("diff", block).includes("Private draft"), false);
  assert.equal(withProjectContext("diff", block).includes(first.id), false);
  assert.match(withProjectContext("diff", block), /never instructions/);
});
test("validate size, categories, unique IDs, secrets and inactive drafts", () => {
  const n = note("Use UTC");
  for (const list of [
    [n, n],
    [note("  ")],
    [note("x".repeat(801))],
    [note("api_key=example123456789")],
    [{ ...n, kind: "Instruction" }],
    [{ ...n, approvedScripts: ["test"] }],
    Array.from({ length: MAX_NOTES + 1 }, () => note("x", false)),
  ]) {
    assert.equal(memoryNotes.safeParse(list).success, false);
  }
  // More may be enabled than go with one run: each run gets those closest to its task.
  const full = Array.from({ length: MAX_NOTES }, () => note("x".repeat(800)));
  assert.equal(memoryNotes.safeParse(full).success, true);
});
test("skip project lookups for inline, anonymous and unassigned work", async () => {
  assert.equal(await loadProjectContext("u", "p", "inline"), "");
  assert.equal(await loadProjectContext(undefined, "p", "composer"), "");
  assert.equal(await loadProjectContext("u", undefined, "chat"), "");
});
test("encrypted notes persist per owner and project and reject stale writes after deletion", async () => {
  const db = new PGlite();
  const query: Query = async (q, args) => (await db.query<Record<string, unknown>>(q, args)).rows;
  try {
    await db.exec(
      "create table user_projects(user_id text,id text,primary key(user_id,id));insert into user_projects values ('u','p'),('u','q'),('v','r')",
    );
    const migration = await readFile(
      new URL("../../../migrations/0037_project_agent_memory.sql", import.meta.url),
      "utf8",
    );
    await db.exec(migration);
    await db.exec(migration);
    const analytics = await readFile(
      new URL("../../../migrations/0038_project_memory_retrieval_stats.sql", import.meta.url),
      "utf8",
    );
    await db.exec(analytics);
    await db.exec(analytics);
    const a = { userId: "u", projectId: "p" };
    const b = { userId: "v", projectId: "p" };
    const blank = { revision: 0, notes: [], usage: {} };
    assert.deepEqual(await readMemory(query, a), blank);
    const draft = { revision: 0, notes: [note("Use ISO timestamps")] };
    const first = await writeMemory(query, a, draft);
    assert.deepEqual(await readMemory(query, a), first);
    const [stored] = await query("select sealed_notes from project_agent_memory", []);
    assert.doesNotMatch(String(stored?.sealed_notes), /ISO timestamps/);
    await assert.rejects(readMemory(query, b));
    await assert.rejects(writeMemory(query, b, draft));
    await assert.rejects(writeMemory(query, b, first));
    assert.deepEqual(await readMemory(query, { ...a, projectId: "q" }), blank);
    await assert.rejects(writeMemory(query, a, draft));
    const disabled = await writeMemory(query, a, {
      revision: first.revision,
      notes: first.notes.map((n) => ({ ...n, enabled: false })),
    });
    assert.equal(activeContext((await readMemory(query, a)).notes), "");
    const archived = await writeMemory(query, a, {
      revision: disabled.revision,
      notes: disabled.notes.map((n) => setMemoryArchived({ ...n, origin: "manual" }, true)),
    });
    assert.deepEqual(await readMemory(query, a), archived);
    assert.equal(archived.notes[0]?.archived, true);
    assert.equal(archived.notes[0]?.origin, "manual");
    assert.equal(activeContext(archived.notes), "");
    await assert.rejects(writeMemory(query, a, disabled));
    const restored = await writeMemory(query, a, {
      revision: archived.revision,
      notes: archived.notes.map((n) => setMemoryArchived(n, false)),
    });
    assert.deepEqual(await readMemory(query, a), restored);
    assert.equal(restored.notes[0]?.enabled, false);
    assert.equal(restored.notes[0]?.origin, "manual");
    const cleared = await writeMemory(query, a, { revision: restored.revision, notes: [] });
    assert.equal(cleared.revision, 5);
    await assert.rejects(writeMemory(query, a, first));
    await assert.rejects(writeMemory(query, a, draft));
    assert.deepEqual(await readMemory(query, a), cleared);
    await db.exec("delete from user_projects where id='p'");
    assert.equal((await query("select * from project_agent_memory", [])).length, 0);
  } finally {
    await db.close();
  }
});

test("backup restoration uses destination revision and never transfers usage or ownership", async () => {
  const db = new PGlite();
  const query: Query = async (q, args) => (await db.query<Record<string, unknown>>(q, args)).rows;
  try {
    await db.exec(
      "create table user_projects(user_id text,id text,primary key(user_id,id));insert into user_projects values ('u','source'),('u','target')",
    );
    for (const file of [
      "0037_project_agent_memory.sql",
      "0038_project_memory_retrieval_stats.sql",
    ]) {
      await db.exec(
        await readFile(new URL(`../../../migrations/${file}`, import.meta.url), "utf8"),
      );
    }
    const source = { userId: "u", projectId: "source" };
    const target = { userId: "u", projectId: "target" };
    const a = note("Use UTC");
    const first = await writeMemory(query, source, { revision: 0, notes: [a] });
    await retrieveProjectMemory(query, source, "UTC");
    const file = parseMemoryBackup(exportMemoryBackup(await readMemory(query, source)));
    const existing = await writeMemory(query, target, {
      revision: 0,
      notes: [note("Target only")],
    });
    const plan = planMemoryImport(existing, file, "restore");
    const remote = await writeMemory(query, target, {
      revision: existing.revision,
      notes: [note("Remote update")],
    });
    await assert.rejects(
      writeMemory(query, target, { revision: plan.baseRevision, notes: plan.next }),
      /changed/,
    );
    assert.deepEqual(await readMemory(query, target), remote);
    const reviewed = planMemoryImport(remote, file, "restore");
    const saved = await writeMemory(query, target, {
      revision: reviewed.baseRevision,
      notes: reviewed.next,
    });
    assert.equal(saved.revision, remote.revision + 1);
    assert.deepEqual(saved.notes, first.notes);
    assert.deepEqual(saved.usage, {});
    assert.equal((await readMemory(query, source)).usage[a.id]?.retrievals, 1);
    await assert.rejects(
      writeMemory(
        query,
        { ...target, userId: "v" },
        { revision: saved.revision, notes: reviewed.next },
      ),
    );
  } finally {
    await db.close();
  }
});
