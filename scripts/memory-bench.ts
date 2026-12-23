/**
 * Memory benchmark: does a run get the project notes that its task needs?
 *
 *   npm run bench:memory [-- --update]
 *   node --experimental-strip-types scripts/memory-bench.ts [--held-out | --history]
 *
 * The first is what CI runs: both halves of `memory-questions.ts`, failing when a half finds
 * fewer notes than `memory-baseline.json` says. The second names the misses of the half for
 * tuning. As with the code search (`retrieval-bench.ts`): tune on that half and on past
 * changes, and do not change anything in response to the held-out one.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "../packages/agent-check/src/git.ts";
import { selectMemory } from "../src/lib/agent/memory-retrieval.ts";
import { CONTEXT_LIMIT, type MemoryNote } from "../src/lib/agent/project-memory.ts";
import { memoryTask } from "../src/lib/agent/subject.ts";
import { PROJECTS } from "./memory-questions.ts";
import { loadCommit, pastChanges } from "./retrieval-bench.ts";

const ROOT = join(import.meta.dirname, "..");

/** These projects have a quarter of the notes a project may keep, so a quarter of the room. */
const ROOM = CONTEXT_LIMIT / 4;

function score(heldOut: boolean) {
  let needed = 0;
  let sent = 0;
  const misses: string[] = [];
  for (const { name, notes: saved, questions, heldOut: half } of PROJECTS) {
    if (half !== heldOut) continue;
    const notes = Object.entries(saved).map(([id, note]): MemoryNote => {
      const [kind, text] = note.split(/: (.*)/s) as [MemoryNote["kind"], string];
      return { id, kind, text, enabled: true };
    });
    for (const [task, keys] of Object.entries(questions)) {
      const { noteIds } = selectMemory(notes, task, ROOM);
      for (const key of keys.split(" ")) {
        if (!saved[key]) throw new Error(`${name} has no note "${key}".`);
        needed++;
        if (noteIds.includes(key)) sent++;
        else misses.push(`${name}: ${task}  →  ${key}`);
      }
    }
  }
  return { needed, sent, misses };
}

/**
 * Notes in the form the app suggests them after a fix, `path — what was done`, made of the
 * last 100 changes before a past change of this project. It needs those about the files it
 * went on to change.
 */
function history() {
  const total = { tasks: 0, needed: 0, sent: 0 };
  for (const { q, expect, before } of pastChanges()) {
    const log = git(
      ["log", "--no-merges", "-n", "400", "--name-only", "--format=%x01%s", before],
      ROOT,
    );
    const notes = new Map<string, MemoryNote & { path: string }>();
    for (const entry of log.split("\x01").slice(1)) {
      const [subject = "", ...changed] = entry.trim().split("\n");
      const path = changed.find((file) =>
        /^(src|scripts|packages|server)\/(?!.*\.test\.).+\.(tsx?|mjs)$/.test(file),
      );
      if (!path || notes.size === 100) continue;
      const text = `${path} — ${subject}`;
      notes.set(text, { id: text, kind: "Solution", text, enabled: true, path });
    }
    const needed = [...notes.values()].filter(({ path }) => expect.includes(path));
    if (notes.size < 60 || !needed.length || needed.length > 12) continue;
    const files = Object.entries(loadCommit(before)).map(([path, content]) => ({ path, content }));
    // Saved in the order they were made.
    const { noteIds } = selectMemory(
      [...notes.values()].reverse(),
      memoryTask({ instruction: q, history: [], files }),
    );
    total.tasks++;
    total.needed += needed.length;
    total.sent += needed.filter(({ id }) => noteIds.includes(id)).length;
  }
  console.log(
    `Past changes: ${total.tasks} tasks were sent ${total.sent} of the ${total.needed} notes about the files they changed.`,
  );
}

type Baseline = Record<"dev" | "heldOut", { needed: number; sent: number }>;

/** Both halves. Which held-out tasks missed a note is never printed. */
function gate(update: boolean) {
  const path = join(ROOT, "scripts/memory-baseline.json");
  const was = JSON.parse(readFileSync(path, "utf8")) as Baseline;
  const count = (heldOut: boolean) => {
    const { needed, sent } = score(heldOut);
    return { needed, sent };
  };
  const now: Baseline = { dev: count(false), heldOut: count(true) };
  let worse = false;
  for (const [half, label] of [
    ["dev", "Dev"],
    ["heldOut", "Held-out"],
  ] as const) {
    const { needed, sent } = now[half];
    console.log(
      `${label}: the tasks are sent ${sent} of the ${needed} notes they need (was ${was[half].sent} of ${was[half].needed}).`,
    );
    worse ||= sent / needed < was[half].sent / was[half].needed;
  }
  if (update) writeFileSync(path, `${JSON.stringify(now, null, 2)}\n`);
  else if (worse) {
    console.error(
      "Tasks get fewer of the notes they need. Fix it, or accept the new numbers with: npm run bench:memory -- --update",
    );
    process.exitCode = 1;
  }
}

if (process.argv.includes("--check")) gate(process.argv.includes("--update"));
else if (process.argv.includes("--history")) history();
else {
  const heldOut = process.argv.includes("--held-out");
  const { needed, sent, misses } = score(heldOut);
  console.log(
    `${heldOut ? "Held-out" : "Dev"}: the tasks are sent ${sent} of the ${needed} notes they need.`,
  );
  for (const miss of misses) console.log(`  missed: ${miss}`);
}
