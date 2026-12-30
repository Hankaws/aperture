import { test } from "node:test";
import assert from "node:assert/strict";
import { inOneTab } from "./one-tab.ts";

type Locks = NonNullable<Parameters<typeof inOneTab>[2]>;

/** As the browser: one holder per name, and nobody waits with `ifAvailable`. */
function browserLocks(): Locks {
  const held = new Set<string>();
  const request = async (name: string, _: unknown, work: (lock: unknown) => Promise<void>) => {
    if (held.has(name)) return work(null);
    held.add(name);
    try {
      return await work({ name });
    } finally {
      held.delete(name);
    }
  };
  return { request } as unknown as Locks;
}

test("two tabs at once: one does the work, and the other says it did not", async () => {
  const locks = browserLocks();
  const done: string[] = [];
  const tab = (name: string, of = "send") => inOneTab(of, async () => void done.push(name), locks);
  assert.deepEqual(await Promise.all([tab("a"), tab("b"), tab("c", "other")]), [true, false, true]);
  assert.deepEqual(done.sort(), ["a", "c"]);
  assert.equal(await tab("b"), true);
});

test("without locks, or where a page may not take them, the work still runs once", async () => {
  let runs = 0;
  const work = async () => void runs++;
  assert.equal(await inOneTab("send", work, undefined), true);
  const refuses = { request: async () => Promise.reject(new Error("SecurityError")) };
  assert.equal(await inOneTab("send", work, refuses as unknown as Locks), true);
  assert.equal(runs, 2);
});

test("work that fails is not tried a second time", async () => {
  let runs = 0;
  const fails = async () => {
    runs++;
    throw new Error("no");
  };
  await assert.rejects(inOneTab("send", fails, browserLocks()), /no/);
  await assert.rejects(inOneTab("send", fails, undefined), /no/);
  assert.equal(runs, 2);
});

test("the tab that finished may start again at once, and is not ignored", async () => {
  const locks = browserLocks();
  let runs = 0;
  let finish = () => {};
  const first = inOneTab("send", () => new Promise<void>((done) => (finish = done)), locks);
  const again = () => inOneTab("send", async () => void runs++, locks);
  assert.equal(await again(), false, "still at it");
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([await again(), await first, runs], [true, true, 1]);
});
