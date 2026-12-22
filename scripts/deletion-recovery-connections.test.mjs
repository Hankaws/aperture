import test from "node:test";
import assert from "node:assert/strict";
import { applyConfiguration, readConfiguration } from "./deletion-recovery-connections.mjs";

const primary = "postgresql://reader:test@primary.example:5432/app?sslmode=verify-full";
const journal = "postgresql://reader:test@ledger.example:5432/ledger?sslmode=verify-full";
const env = {
  APERTURE_RECOVERY_PRIMARY_READER_URL: primary,
  APERTURE_DELETION_LEDGER_READER_URL: journal,
  APERTURE_DELETION_LEDGER_ID: "4e6904d0-3518-4b6b-9177-309f561cfad1",
  APERTURE_DELETION_LEDGER_MIN_HEAD: "2",
  APERTURE_RECOVERY_OWNER_ID: "fixture-owner",
  APERTURE_RECOVERY_OPERATION_ID: "fixture-claim",
};
test("monitor requires explicit distinct read-only endpoints and a verified checkpoint", () => {
  assert.equal(readConfiguration(env).overdueSeconds, 300);
  assert.throws(() => readConfiguration({ DATABASE_URL: primary }));
  assert.throws(() => readConfiguration({ ...env, APERTURE_DELETION_LEDGER_MIN_HEAD: undefined }));
  assert.throws(() => readConfiguration({ ...env, APERTURE_DELETION_LEDGER_READER_URL: primary }));
  assert.throws(() => readConfiguration({ ...env, APERTURE_DELETION_OVERDUE_SECONDS: "0" }));
  assert.throws(() =>
    readConfiguration({
      ...env,
      APERTURE_RECOVERY_PRIMARY_READER_URL: primary.replace("verify-full", "disable"),
    }),
  );
});
test("repair defaults to read-only, requires exact independent confirmation and matching writer endpoints", () => {
  const read = readConfiguration(env);
  assert.deepEqual(applyConfiguration(env, read, []), {
    target: { ownerId: "fixture-owner", operationId: "fixture-claim" },
    apply: false,
  });
  const write = {
    ...env,
    APERTURE_RECOVERY_CONFIRM_OPERATION_ID: "fixture-claim",
    APERTURE_RECOVERY_PRIMARY_WRITER_URL: primary.replace("reader:", "operator:"),
    APERTURE_DELETION_LEDGER_DATABASE_URL: journal.replace("reader:", "writer:"),
  };
  assert.equal(applyConfiguration(write, read, ["--apply", "--confirm-settled"]).apply, true);
  assert.throws(() => applyConfiguration(write, read, ["--apply"]));
  assert.throws(() => applyConfiguration(write, read, ["--confirm-settled"]));
  assert.throws(() =>
    applyConfiguration({ ...write, APERTURE_RECOVERY_CONFIRM_OPERATION_ID: "wrong" }, read, [
      "--apply",
      "--confirm-settled",
    ]),
  );
  assert.throws(() =>
    applyConfiguration(
      { ...write, APERTURE_RECOVERY_PRIMARY_WRITER_URL: primary.replace("/app?", "/different?") },
      read,
      ["--apply", "--confirm-settled"],
    ),
  );
});
