import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { openArchive, recoveryTarget, rehearseRecovery, sealArchive } from "./recovery-fixture.mjs";

test("recovery archive rejects wrong keys, altered headers, tampering and truncation", () => {
  const key = randomBytes(32);
  const body = Buffer.from("synthetic private archive");
  const sealed = sealArchive(body, key);
  assert(!sealed.includes(body));
  assert.deepEqual(openArchive(sealed, key), body);
  assert(!sealArchive(body, key).equals(sealed));
  assert.throws(() => openArchive(sealed, randomBytes(32)));
  assert.throws(() => openArchive(sealed.subarray(0, -1), key));
  for (const index of [0, 30, sealed.length - 1]) {
    const changed = Buffer.from(sealed);
    changed[index] ^= 1;
    assert.throws(() => openArchive(changed, key));
  }
  assert.throws(() => sealArchive(body, Buffer.alloc(12)));
});

test("recovery driver rejects non-fixture databases and malformed service IDs", () => {
  const target = {
    APERTURE_RECOVERY_TEST_DATABASE_URL:
      "postgresql://aperture_test:local_ci_only@127.0.0.1:5432/aperture_recovery_test",
    APERTURE_RECOVERY_TEST_CONTAINER_ID: "a".repeat(64),
  };
  assert.equal(recoveryTarget(target).url.pathname, "/aperture_recovery_test");
  for (const url of [
    "postgresql://aperture_test:local_ci_only@db.example:5432/aperture_recovery_test",
    target.APERTURE_RECOVERY_TEST_DATABASE_URL.replace("/aperture_recovery_test", "/postgres"),
    target.APERTURE_RECOVERY_TEST_DATABASE_URL.replace("local_ci_only", "real-password"),
    target.APERTURE_RECOVERY_TEST_DATABASE_URL + "?sslmode=require",
  ])
    assert.throws(() => recoveryTarget({ ...target, APERTURE_RECOVERY_TEST_DATABASE_URL: url }));
  assert.throws(() =>
    recoveryTarget({ ...target, APERTURE_RECOVERY_TEST_CONTAINER_ID: "production" }),
  );
  assert.throws(() => recoveryTarget({ DATABASE_URL: target.APERTURE_RECOVERY_TEST_DATABASE_URL }));
});

test("disposable PGlite archive restores, replays deletions, quarantines work and survives key rotation", async () => {
  await rehearseRecovery({
    create: async () => new PGlite(),
    export: async (db) => Buffer.from(await (await db.dumpDataDir("gzip")).arrayBuffer()),
    restore: async (bytes) => new PGlite({ loadDataDir: new Blob([bytes]) }),
    destroy: (db) => db.close(),
  });
});
