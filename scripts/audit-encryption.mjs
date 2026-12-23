#!/usr/bin/env node
// Operator-only, never called by a build or request. No fallback database.
import pg from "pg";
import { auditEncryptedStorage, reencryptStorage } from "../src/lib/security/reencrypt.ts";
import { secretKeys } from "../src/lib/security/secrets.server.ts";

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== "--rotate")) {
    console.error("Usage: npm run audit:encryption -- [--rotate]");
    process.exitCode = 2;
    return;
  }
  const url = process.env.DATABASE_URL?.trim();
  const legacy = (
    process.env.BETTER_AUTH_SECRET ||
    process.env.GROK_AUTH_CLIENT_SECRET ||
    ""
  ).trim();
  const current = process.env.APERTURE_SECRETS_KEY?.trim() ?? "";
  const previous = process.env.APERTURE_SECRETS_KEY_PREVIOUS?.trim() ?? "";
  if (!url || !legacy || current.length < 32 || (previous && previous.length < 32)) {
    console.error(
      "Explicit DATABASE_URL, sign-in secret and valid secrets key configuration required.",
    );
    process.exitCode = 2;
    return;
  }
  const keys = secretKeys();
  if (!keys.current) {
    process.exitCode = 2;
    return;
  }
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
    const query = async (text, params) => (await client.query(text, params)).rows;
    if (args[0] === "--rotate") {
      console.log(JSON.stringify({ rotation: await reencryptStorage(query, keys) }));
    }
    // Audit one coherent snapshot, with database-enforced read-only access.
    await client.query("begin isolation level repeatable read read only");
    const audit = await auditEncryptedStorage(query, keys);
    await client.query("commit");
    console.log(JSON.stringify(audit, null, 2));
    if (audit.retirementBlocked) process.exitCode = 1;
  } finally {
    await client.end();
  }
}

main().catch(() => {
  // Driver errors can contain SQL data or connection details. Never echo them.
  console.error(
    "Encryption verification did not complete. Check configuration, schema and database availability.",
  );
  process.exitCode = 2;
});
