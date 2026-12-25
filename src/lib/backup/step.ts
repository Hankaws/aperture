/**
 * One request of putting a copy back: its first line says what to do, and the rows for that follow,
 * one a line, all of it packed. A copy as a whole is more than a host takes at once.
 */
import { gunzipSync, gzipSync } from "node:zlib";
import type { Query } from "../security/reencrypt.ts";
import type { CopyHead, CopyRow } from "./copy.ts";
import { CannotRestore, endRestore, putRows, startRestore } from "./restore.ts";

type Step =
  { do: "start"; head: CopyHead; replace?: number } | { do: "rows"; copy: string } | { do: "end" };

/** Far more than scripts/backup.ts puts into one step. */
const MAX_UNPACKED = 256 * 1024 * 1024;

export const packStep = (step: Step, rows: readonly CopyRow[] = []): Buffer<ArrayBuffer> =>
  gzipSync([step, ...rows].map((line) => JSON.stringify(line)).join("\n"));

/** All of the step is kept, or nothing of it. `body` is what to answer. */
export async function takeStep(
  packed: Uint8Array,
  inTransaction: <T>(work: (query: Query) => Promise<T>) => Promise<T>,
): Promise<{ status: 200 | 409 | 500; body: Record<string, unknown> }> {
  try {
    const text = gunzipSync(packed, { maxOutputLength: MAX_UNPACKED }).toString();
    const [first, ...rows] = text.split("\n");
    const step = JSON.parse(first!) as Step;
    if (step.do === "start") {
      const { head, replace } = step;
      return { status: 200, body: await inTransaction((q) => startRestore(q, head, replace)) };
    }
    if (step.do === "rows") {
      const copied = rows.map((row) => JSON.parse(row) as CopyRow);
      const now = new Date().toISOString();
      await inTransaction((q) => putRows(q, step.copy, copied, now));
      return { status: 200, body: { put: copied.length } };
    }
    return { status: 200, body: { rows: await inTransaction(endRestore) } };
  } catch (error) {
    if (error instanceof CannotRestore) return { status: 409, body: { error: error.message } };
    console.error("[backup] a step of putting a copy back failed", error);
    const why = error instanceof Error ? error.message : String(error);
    return {
      status: 500,
      body: { error: `This step failed, and nothing of it was kept: ${why}` },
    };
  }
}
