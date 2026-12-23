/**
 * Before reverting from Phase 6.4 to 6.3, check each project's latest export locally.
 * node --experimental-strip-types scripts/check-memory-rollback.mjs < backup.json
 * Exit 0 for compatible, 1 for incompatible, 2 for unreadable or invalid input.
 * Never print note contents or identifiers. This does not change the project.
 */
import { parseMemoryBackup, MEMORY_BACKUP_MAX_BYTES } from "../src/lib/agent/memory-backup.ts";
import { activeContext } from "../src/lib/agent/project-memory.ts";

async function check() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > MEMORY_BACKUP_MAX_BYTES) throw new Error();
    chunks.push(chunk);
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  const { notes } = parseMemoryBackup(text);
  const size = activeContext(notes).length;
  // These are the fixed Phase 6.3 limits, independent of current retrieval settings.
  if (notes.length > 24)
    console.error(`Phase 6.3 accepts 24 notes including archived notes. Found ${notes.length}.`);
  if (size > 4000)
    console.error(`Phase 6.3 accepts 4000 enabled context characters. Found ${size}.`);
  if (notes.length > 24 || size > 4000) return 1;
  console.log("This export fits the Phase 6.3 project note limits.");
  return 0;
}

try {
  process.exitCode = await check();
} catch {
  console.error("Cannot verify rollback. Supply a valid Aperture project memory export on stdin.");
  process.exitCode = 2;
}
