import test from "node:test";
import assert from "node:assert/strict";
import { restoreConfiguration } from "./isolated-restore-config.mjs";

const env = {
  APERTURE_ISOLATED_RESTORE_DATABASE_URL:
    "postgresql://aperture_recovery_operator:test@restore.example/aperture_recovery_fixture01?sslmode=verify-full",
  APERTURE_DELETION_LEDGER_READER_URL:
    "postgresql://reader:test@ledger.example/ledger?sslmode=verify-full",
  APERTURE_ISOLATED_RESTORE_SOURCE_HOST: "primary.example",
  APERTURE_ISOLATED_RESTORE_ID: "8cb710ce-0159-4e81-92fb-7f9fde3ad403",
  APERTURE_DELETION_LEDGER_ID: "4e6904d0-3518-4b6b-9177-309f561cfad1",
  APERTURE_RESTORE_EXACT_HEAD: "42",
};
test("restore plan and verification require explicit named isolated TLS target and exact checkpoint", () => {
  assert.equal(restoreConfiguration(env, []).mode, "plan");
  assert.equal(restoreConfiguration(env, ["--verify"]).mode, "verify");
  for (const patch of [
    { APERTURE_ISOLATED_RESTORE_SOURCE_HOST: "restore.example." },
    { APERTURE_ISOLATED_RESTORE_SOURCE_HOST: "ledger.example" },
    { APERTURE_ISOLATED_RESTORE_SOURCE_HOST: undefined },
    { APERTURE_RESTORE_EXACT_HEAD: undefined },
    { APERTURE_ISOLATED_RESTORE_ID: "wrong" },
    {
      APERTURE_ISOLATED_RESTORE_DATABASE_URL: env.APERTURE_ISOLATED_RESTORE_DATABASE_URL.replace(
        "/aperture_recovery_fixture01",
        "/app",
      ),
    },
    {
      APERTURE_ISOLATED_RESTORE_DATABASE_URL: env.APERTURE_ISOLATED_RESTORE_DATABASE_URL.replace(
        "aperture_recovery_operator:",
        "app:",
      ),
    },
    {
      APERTURE_ISOLATED_RESTORE_DATABASE_URL: env.APERTURE_ISOLATED_RESTORE_DATABASE_URL.replace(
        "verify-full",
        "require",
      ),
    },
    {
      APERTURE_DELETION_LEDGER_READER_URL: env.APERTURE_DELETION_LEDGER_READER_URL.replace(
        "ledger.example",
        "restore.example",
      ),
    },
  ])
    assert.throws(() => restoreConfiguration({ ...env, ...patch }, []));
  assert.throws(() =>
    restoreConfiguration({ DATABASE_URL: env.APERTURE_ISOLATED_RESTORE_DATABASE_URL }, []),
  );
});

test("apply requires both exact confirmations with explicit external review", () => {
  const confirmed = {
    ...env,
    APERTURE_RESTORE_CONFIRM_ID: env.APERTURE_ISOLATED_RESTORE_ID,
    APERTURE_RESTORE_CONFIRM_HEAD: "42",
  };
  const args = ["--apply", "--confirm-isolated-and-reviewed"];
  assert.equal(restoreConfiguration(confirmed, args).mode, "apply");
  assert.throws(() => restoreConfiguration(env, args));
  assert.throws(() => restoreConfiguration(confirmed, ["--apply"]));
  assert.throws(() => restoreConfiguration(confirmed, ["--verify", "--apply"]));
  assert.throws(() =>
    restoreConfiguration({ ...confirmed, APERTURE_RESTORE_CONFIRM_HEAD: "43" }, args),
  );
  assert.throws(() =>
    restoreConfiguration(
      { ...confirmed, APERTURE_RESTORE_CONFIRM_ID: env.APERTURE_DELETION_LEDGER_ID },
      args,
    ),
  );
  // Only an exact decision about restored password sign-ins is passed on.
  assert.equal(restoreConfiguration(confirmed, args).passwords, undefined);
  for (const passwords of ["keep", "revoke"])
    assert.equal(
      restoreConfiguration({ ...confirmed, APERTURE_RESTORE_PASSWORDS: passwords }, args).passwords,
      passwords,
    );
  assert.throws(() =>
    restoreConfiguration({ ...confirmed, APERTURE_RESTORE_PASSWORDS: "yes" }, args),
  );
});
