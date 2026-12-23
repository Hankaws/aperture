import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
async function sources(directory) {
  const entries = await readdir(join(root, directory), { withFileTypes: true }).catch((error) => {
    if (error.code === "ENOENT" && directory === "server") return [];
    throw error;
  });
  const results = [];
  for (const entry of entries) {
    const path = directory + "/" + entry.name;
    if (entry.isDirectory()) results.push(...(await sources(path)));
    else if (/\.(?:[cm]?js|tsx?)$/.test(path) && !/\.(?:test|spec|d)\.[^.]+$/.test(path))
      results.push(path);
  }
  return results;
}

test("runtime SQL drivers have only the reviewed application and independent-journal entry points", async () => {
  const allowed = new Set([
    "src/lib/db.ts", // pg type parser configuration; no raw connection
    "src/lib/runtime-postgres.server.ts", // application pool, guarded checkout
    "src/lib/account/deletion-journal.server.ts", // independently configured append-only journal
  ]);
  const offenders = [];
  for (const file of [...(await sources("src")), ...(await sources("server"))]) {
    const code = await readFile(join(root, file), "utf8");
    if (
      /(?:from\s*|import\s*\(\s*|require\s*\(\s*)["'](?:pg|pg-pool|postgres|@neondatabase\/serverless)["']/.test(
        code,
      ) &&
      !allowed.has(file)
    )
      offenders.push(file);
  }
  assert.deepEqual(offenders, [], "Review new SQL drivers before allowing runtime bypasses.");
  for (const file of ["src/lib/db.ts", "src/lib/auth/server.ts"]) {
    const code = await readFile(join(root, file), "utf8");
    assert.doesNotMatch(code, /\bnew\s+(?:pg\.)?(?:Pool|Client)\s*\(/);
  }
});

test("known app, auth cache/HTTP, scheduler, health and deploy paths retain runtime gates", async () => {
  const checks = {
    "src/lib/db.ts": [/checkoutRuntimeConnection\(pool\)/, /createRuntimePostgresPool\(/],
    "src/lib/auth/server.ts": [/runtimeAuthDialect\(databaseUrl\)/],
    "src/lib/auth/verify.server.ts": [
      /await assertRuntimeDatabaseAvailable\(\)/,
      /if \(!\(await sessionIsLive\(/,
    ],
    "src/lib/auth/popup.server.ts": [/withRuntimeHttpGate\(assertRuntimeDatabaseAvailable,/],
    "src/routes/api/auth/$.ts": [
      /withRuntimeHttpGate\(assertRuntimeDatabaseAvailable,/,
      /auth\.handler\(await withoutStaleSession\(/,
    ],
    "src/lib/mcp-server/tokens.server.ts": [/await findAgentToken\(sql, token\)/],
    "src/routes/api/schedules.ts": [/withRuntimeHttpGate\(assertRuntimeDatabaseAvailable,/],
    "src/routes/api/health.ts": [/dbSource\s*!==\s*"pglite"\s*\|\|/],
    "src/lib/agent/account-run-fence.server.ts": [/await assertRuntimeDatabaseAvailable\(\)/],
    "src/lib/security/rate-limit.ts": [
      /if\s*\(isRuntimeDatabaseUnavailable\(error\)\)\s*return false/,
    ],
    "scripts/migrate.mjs": [
      /assertRuntimeDatabaseUrl\(databaseUrl\)/,
      /checkoutRuntimeConnection\(pool\)/,
    ],
  };
  for (const [file, patterns] of Object.entries(checks)) {
    const code = await readFile(join(root, file), "utf8");
    for (const pattern of patterns) assert.match(code, pattern, file);
  }
});
