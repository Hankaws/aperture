import test from "node:test";
import assert from "node:assert/strict";
import { assertRestoreIsolation } from "./isolated-recovery.ts";
import type { JournalQuery } from "./deletion-journal.ts";

const identity = {
  database: "aperture_recovery_fixture01",
  role: "aperture_recovery_operator",
  marker: "8cb710ce-0159-4e81-92fb-7f9fde3ad403",
};
const evidence = {
  database: identity.database,
  role: identity.role,
  session_role: identity.role,
  marker: "aperture-isolated-recovery:" + identity.marker,
  owner: true,
  privileged: false,
  other_login_access: false,
  other_clients: false,
};
const fixture = (row: unknown): JournalQuery => ({
  async query<T>(text: string): Promise<T[]> {
    if (text.includes("pg_stat_clear_snapshot")) return [];
    assert(text.includes("pg_stat_activity"));
    return row ? [row as T] : [];
  },
});
test("restore gate requires exact marker, database, session owner, unprivileged login and isolated access", async () => {
  await assertRestoreIsolation(fixture(evidence), identity);
  for (const patch of [
    { database: "production" },
    { role: "other" },
    { session_role: "other" },
    { marker: null },
    { owner: false },
    { privileged: true },
    { other_login_access: true },
    { other_clients: true },
    { other_clients: undefined },
  ]) {
    await assert.rejects(
      assertRestoreIsolation(fixture({ ...evidence, ...patch }), identity),
      /isolation not verified/,
    );
  }
  await assert.rejects(assertRestoreIsolation(fixture(null), identity), /isolation not verified/);
  await assert.rejects(
    assertRestoreIsolation(fixture(evidence), { ...identity, database: "production" }),
    /Dedicated recovery/,
  );
});
