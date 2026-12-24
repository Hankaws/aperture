import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  readMemory,
  retrieveProjectMemory,
  retrieveProjectMemorySnapshot,
  writeMemory,
} from "./memory-store.server.ts";
import { selectMemory } from "./memory-retrieval.ts";
import { previewMemoryContext } from "./memory-context-preview.ts";
import type { Query } from "../jobs/retention.ts";
import { sealText } from "../security/at-rest.ts";
import { CONTEXT_LIMIT, MAX_NOTES, setMemoryArchived, type MemoryNote } from "./project-memory.ts";
import { memoryTask } from "./subject.ts";

function note(text: string, kind: MemoryNote["kind"] = "Decision"): MemoryNote {
  return { id: crypto.randomUUID(), kind, text, enabled: true };
}

test("selection identifies only notes that fit the context budget", () => {
  const mandatory = note("Use UTC");
  const tooLong = note("database ".repeat(70), "Solution");
  const archived = setMemoryArchived(note("archived"), true);
  const selected = selectMemory([tooLong, archived, mandatory], "database", 100);
  assert.deepEqual(selected.noteIds, [mandatory.id]);
  assert.deepEqual(JSON.parse(selected.context), [{ category: "Decision", note: "Use UTC" }]);
  assert.deepEqual(selectMemory([mandatory], "task", 0), { context: "", noteIds: [] });
});

test("server retrieval statistics are scoped, bounded by saved notes and do not change edit revision", async () => {
  const db = new PGlite();
  const query: Query = async (q, args) => (await db.query<Record<string, unknown>>(q, args)).rows;
  try {
    await db.exec(
      "create table user_projects(user_id text,id text,primary key(user_id,id));insert into user_projects values ('u','p'),('u','q'),('v','p')",
    );
    for (const file of [
      "0037_project_agent_memory.sql",
      "0038_project_memory_retrieval_stats.sql",
    ]) {
      const sql = await readFile(new URL(`../../../migrations/${file}`, import.meta.url), "utf8");
      await db.exec(sql);
    }
    const a = { userId: "u", projectId: "p" };
    const b = { userId: "v", projectId: "p" };
    const c = { userId: "u", projectId: "q" };
    const active = note("Use private database timestamps");
    const disabled = { ...note("disabled"), enabled: false };
    const archived = setMemoryArchived(note("archived"), true);
    const draft = { revision: 0, notes: [active, disabled, archived] };
    const first = await writeMemory(query, a, draft);
    await writeMemory(query, b, draft);
    await writeMemory(query, c, draft);
    assert.deepEqual(first.usage, {});
    const preview = previewMemoryContext((await readMemory(query, a)).notes, "private draft");
    assert.deepEqual(
      preview.entries.map((entry) => entry.id),
      [active.id],
    );
    assert.deepEqual((await readMemory(query, a)).usage, {});
    assert.equal((await readMemory(query, a)).revision, first.revision);

    const [snapshot] = await Promise.all([
      retrieveProjectMemorySnapshot(query, a, "private task"),
      retrieveProjectMemory(query, a, "another private task"),
    ]);
    const { context, receipt } = snapshot;
    assert.deepEqual(receipt, {
      projectId: a.projectId,
      revision: first.revision,
      source: "server",
      entries: [{ id: active.id, category: active.kind }],
      characters: context.length,
    });
    assert.doesNotMatch(JSON.stringify(receipt), /private|retrievals|lastRetrievedAt/);
    assert.deepEqual(JSON.parse(context), [{ category: active.kind, note: active.text }]);
    assert.doesNotMatch(context, /retrievals|lastRetrievedAt/);
    const counted = await readMemory(query, a);
    assert.equal(counted.revision, first.revision);
    assert.equal(counted.usage[active.id]?.retrievals, 2);
    assert.ok(counted.usage[active.id]!.lastRetrievedAt > 0);
    assert.deepEqual(Object.keys(counted.usage), [active.id]);
    assert.deepEqual((await readMemory(query, b)).usage, {});
    assert.deepEqual((await readMemory(query, c)).usage, {});
    await assert.rejects(retrieveProjectMemory(query, { ...a, userId: "not-an-owner" }, "task"));
    const [raw] = await query(
      "select retrieval_stats from project_agent_memory where user_id=$1 and project_id=$2",
      ["u", "p"],
    );
    assert.doesNotMatch(JSON.stringify(raw), /private database|private task|disabled|archived/);

    // A failed analytics update must not block otherwise valid context.
    const unavailable: Query = (q, args) =>
      q.startsWith("update project_agent_memory set retrieval_stats")
        ? Promise.reject(new Error("analytics unavailable"))
        : query(q, args);
    assert.equal(await retrieveProjectMemory(unavailable, a, "task"), context);
    assert.equal((await readMemory(query, a)).usage[active.id]?.retrievals, 2);

    // A normal edit based on the pre-retrieval revision still succeeds.
    const suspended = await writeMemory(query, a, {
      revision: first.revision,
      notes: [setMemoryArchived(active, true), disabled, archived],
    });
    assert.equal(suspended.usage[active.id]?.retrievals, 2);
    assert.equal(await retrieveProjectMemory(query, a, "task"), "");
    const restored = await writeMemory(query, a, {
      revision: suspended.revision,
      notes: [setMemoryArchived(suspended.notes[0]!, false), disabled, archived],
    });
    assert.equal(restored.usage[active.id]?.retrievals, 2);
    assert.equal(await retrieveProjectMemory(query, a, "task"), "");
    const updated = await writeMemory(query, a, {
      revision: restored.revision,
      notes: [active, disabled, archived],
    });
    assert.equal(updated.usage[active.id]?.retrievals, 2);

    // Deletion racing an already loaded context must not recreate a statistic.
    let raced = false;
    const race: Query = async (q, args) => {
      if (q.startsWith("update project_agent_memory set retrieval_stats")) {
        raced = true;
        await writeMemory(query, a, { revision: updated.revision, notes: [disabled, archived] });
      }
      return query(q, args);
    };
    assert.equal(await retrieveProjectMemory(race, a, "task"), context);
    assert.equal(raced, true);
    assert.deepEqual((await readMemory(query, a)).usage, {});
    assert.equal(await retrieveProjectMemory(query, a, "task"), "");
    assert.deepEqual((await readMemory(query, a)).usage, {});
    const [pruned] = await query(
      "select retrieval_stats from project_agent_memory where user_id=$1 and project_id=$2",
      ["u", "p"],
    );
    assert.deepEqual(pruned?.retrieval_stats, {});
    await db.exec("delete from user_projects where user_id='u' and id='p'");
    const rows = await query(
      "select * from project_agent_memory where user_id=$1 and project_id=$2",
      ["u", "p"],
    );
    assert.equal(rows.length, 0);
  } finally {
    await db.close();
  }
});

test("more notes than this version may save are still read, and a run gets those that fit", async () => {
  const many = Array.from({ length: MAX_NOTES * 3 }, (_, i) =>
    note(`Ask before you move the menu or the footer of screen ${i} to another place.`),
  );
  const saved: Query = async (q) =>
    q.startsWith("select")
      ? [{ revision: 7, sealed_notes: sealText(JSON.stringify(many)), retrieval_stats: {} }]
      : [];
  const scope = { userId: "u", projectId: "p" };
  assert.deepEqual((await readMemory(saved, scope)).notes, many);
  const { context, receipt } = await retrieveProjectMemorySnapshot(
    saved,
    scope,
    memoryTask({ instruction: "Move a menu", history: [], files: [] }),
  );
  assert(receipt.entries.length > 0 && receipt.entries.length < many.length);
  assert(context.length <= CONTEXT_LIMIT);
  await assert.rejects(writeMemory(saved, scope, { revision: 7, notes: many }), /Too big/);
});

test("a full memory is saved whole, and each run gets and counts the notes closest to its task", async () => {
  const db = new PGlite();
  const query: Query = async (q, args) => (await db.query<Record<string, unknown>>(q, args)).rows;
  try {
    await db.exec(
      "create table user_projects(user_id text,id text,primary key(user_id,id));insert into user_projects values ('u','p')",
    );
    for (const file of ["0037_project_agent_memory.sql", "0038_project_memory_retrieval_stats.sql"])
      await db.exec(
        await readFile(new URL(`../../../migrations/${file}`, import.meta.url), "utf8"),
      );
    const scope = { userId: "u", projectId: "p" };
    const long = (text: string) => text + " Keep the header as it is.".repeat(28);
    const tax = note(long("src/lib/tax.ts — Add the lines up before dividing."), "Solution");
    const upload = note(long("Send large uploads in parts."), "Failure");
    const others = Array.from({ length: MAX_NOTES - 2 }, (_, i) => note(long(`Rule ${i}.`)));
    const notes = [tax, upload, ...others];
    await writeMemory(query, scope, { revision: 0, notes });
    assert.deepEqual((await readMemory(query, scope)).notes, notes);

    const files = [{ path: "src/lib/tax.ts", content: "export function vat() {}\n" }];
    const run = (instruction: string) =>
      retrieveProjectMemorySnapshot(query, scope, memoryTask({ instruction, history: [], files }));
    const sum = await run("the vat is one cent off");
    const parts = await run("a big upload fails");
    for (const [{ context, receipt }, needed] of [
      [sum, tax],
      [parts, upload],
    ] as const) {
      // Five of the hundred fit: decisions come first, and the one that is needed is among them.
      assert.equal(receipt.entries.length, 5);
      assert.deepEqual(receipt.entries.at(-1), { id: needed.id, category: needed.kind });
      assert.equal(receipt.entries.filter(({ category }) => category === "Decision").length, 4);
      assert.ok(context.length <= CONTEXT_LIMIT);
    }
    const { usage } = await readMemory(query, scope);
    assert.equal(usage[tax.id]?.retrievals, 1);
    assert.equal(usage[upload.id]?.retrievals, 1);
    // The preview, before the run, says the same.
    assert.deepEqual(
      previewMemoryContext(notes, "a big upload fails").entries.map(({ id }) => id),
      parts.receipt.entries.map(({ id }) => id),
    );
  } finally {
    await db.close();
  }
});
