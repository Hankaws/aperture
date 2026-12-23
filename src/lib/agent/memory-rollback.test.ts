import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { exportMemoryBackup } from "./memory-backup.ts";
import { activeContext, type MemoryNote } from "./project-memory.ts";

function check(input: string, expected: number) {
  const script = fileURLToPath(
    new URL("../../../scripts/check-memory-rollback.mjs", import.meta.url),
  );
  const result = spawnSync(process.execPath, ["--experimental-strip-types", script], {
    input,
    encoding: "utf8",
  });
  assert.equal(result.status, expected, result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /private-marker/);
}

function note(): MemoryNote {
  return {
    id: randomUUID(),
    text: "private-marker",
    kind: "Decision",
    enabled: false,
    archived: true,
  };
}

test("rollback counts archived notes and rejects invalid exports", () => {
  const notes = Array.from({ length: 24 }, note);
  check(exportMemoryBackup({ revision: 1, notes }), 0);
  notes.push(note());
  check(exportMemoryBackup({ revision: 1, notes }), 1);
  check("private-marker", 2);
});

test("rollback measures serialized context including escaping", () => {
  const notes = Array.from({ length: 5 }, () => ({
    ...note(),
    enabled: true,
    archived: false,
    text: '"'.repeat(380),
  }));
  notes[4].text += "x".repeat(4000 - activeContext(notes).length);
  assert.equal(activeContext(notes).length, 4000);
  check(exportMemoryBackup({ revision: 1, notes }), 0);
  notes[4].text += "x";
  check(exportMemoryBackup({ revision: 1, notes }), 1);
});
