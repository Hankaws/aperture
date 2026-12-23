import assert from "node:assert/strict";
import test from "node:test";
import { runWithOwnerFence } from "./account-run-fence.ts";

test("a deleted owner or unavailable fence never dispatches external work", async () => {
  for (const check of [
    async () => false,
    async () => {
      throw new Error("offline");
    },
  ]) {
    await assert.rejects(
      runWithOwnerFence(undefined, check, async () => assert.fail("dispatch")),
      /account is no longer available/,
    );
  }
});

test("a deletion during external work aborts its signal and rejects even a late success", async () => {
  let live = true;
  const result = runWithOwnerFence(
    undefined,
    async () => live,
    async (signal) => {
      live = false;
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      return "late success";
    },
    1,
  );
  await assert.rejects(result, /account is no longer available/);
});

test("an ignored cancellation cannot return success if the final database check fails", async () => {
  let live = true;
  await assert.rejects(
    runWithOwnerFence(
      undefined,
      async () => live,
      async () => {
        live = false;
        return "success";
      },
      10000,
    ),
    /account is no longer available/,
  );
});

test("a live account retains success and an already aborted caller cannot dispatch", async () => {
  assert.equal(
    await runWithOwnerFence(
      undefined,
      async () => true,
      async () => "ok",
    ),
    "ok",
  );
  await assert.rejects(
    runWithOwnerFence(
      AbortSignal.abort(),
      async () => true,
      async () => assert.fail("dispatch"),
    ),
    /stopped/,
  );
});

test("an ordinary caller deadline does not discard the loop's partial result", async () => {
  const parent = new AbortController();
  const result = await runWithOwnerFence(
    parent.signal,
    async () => true,
    async (signal, revoked) => {
      parent.abort();
      assert.equal(signal.aborted, true);
      assert.equal(revoked.aborted, false);
      return "partial";
    },
  );
  assert.equal(result, "partial");
});
