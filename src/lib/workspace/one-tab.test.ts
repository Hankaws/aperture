import { test } from "node:test";
import assert from "node:assert/strict";
import { inOneTab, oneAfterAnother } from "./one-tab.ts";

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

/** As the browser without `ifAvailable`: each waits for the one before, until its signal ends the waiting. */
function queue(): Locks {
  let last: Promise<unknown> = Promise.resolve();
  const request = (_: string, { signal }: LockOptions, work: () => Promise<unknown>) => {
    const before = last;
    const turn = new Promise<void>((resolve, reject) => {
      signal!.addEventListener("abort", () => reject(signal!.reason));
      void before.then(() => resolve());
    });
    const held = turn.then(work);
    // Who gives up waiting leaves the queue as it was.
    last = Promise.all([before, held.catch(() => undefined)]);
    return held;
  };
  return { request } as unknown as Locks;
}

test("one after another: the second waits, and both do their work", async () => {
  const locks = queue();
  const log: string[] = [];
  const tab = (name: string) =>
    oneAfterAnother(
      "save",
      async () => {
        log.push(`${name} starts`);
        await new Promise((resolve) => setImmediate(resolve));
        log.push(`${name} ends`);
        return name;
      },
      locks,
    );
  assert.deepEqual(await Promise.all([tab("a"), tab("b")]), ["a", "b"]);
  assert.deepEqual(log, ["a starts", "a ends", "b starts", "b ends"]);
});

test("a tab that never ends is not waited for, and work that fails is not done twice", async () => {
  const locks = queue();
  void oneAfterAnother("save", () => new Promise(() => {}), locks);
  // Node does not stay awake for the timeout of a signal alone.
  const awake = setTimeout(() => {}, 5_000);
  assert.equal(await oneAfterAnother("save", async () => "mine", locks, 20), "mine");
  clearTimeout(awake);
  assert.equal(await oneAfterAnother("save", async () => "no locks", undefined), "no locks");
  let runs = 0;
  const fails = async () => {
    runs += 1;
    throw new Error("no");
  };
  await assert.rejects(oneAfterAnother("save", fails, queue()), /no/);
  assert.equal(runs, 1);
});
