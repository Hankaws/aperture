import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { LEAVING_MS, LEFT, nameWhatLeavingStops } from "./leaving.ts";

const MISSING = "error loading dynamically imported module: https://example.com/assets/pricing.js";

/** A page of the build: what it says when a part of it cannot be loaded, at a time of its own. */
function open(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const page = new EventTarget();
  let loads = 1;
  nameWhatLeavingStops(page, { now: Date.now, reload: () => (loads += 1) });
  return {
    loads: () => loads,
    say: (name: string) => page.dispatchEvent(new Event(name)),
    /** The browser shows the page: the first time, or again just as it was left. */
    show: (persisted: boolean) =>
      page.dispatchEvent(Object.assign(new Event("pageshow"), { persisted })),
    wait: (ms: number) => t.mock.timers.tick(ms),
    fail<T>(error: T): T {
      page.dispatchEvent(Object.assign(new Event("vite:preloadError"), { payload: error }));
      return error;
    },
  };
}

const missing = () => new TypeError(MISSING) as TypeError & PromiseLike<void>;

test("a part that stops loading because the person goes on is not a missing file", (t) => {
  const page = open(t);
  page.say("beforeunload");
  assert.equal(page.fail(missing()).message, LEFT);
  page.wait(LEAVING_MS - 1);
  assert.equal(page.fail(missing()).message, LEFT);
});

test("what is thrown then can be waited for until the next page should be here", async (t) => {
  const page = open(t);
  page.say("beforeunload");
  const error = page.fail(missing());
  let waits = true;
  const over = new Promise<void>((resolve) => {
    error.then(() => {
      waits = false;
      resolve();
    });
  });
  page.wait(LEAVING_MS - 1);
  await Promise.resolve();
  assert.ok(waits);
  page.wait(1);
  await over;
  assert.ok(!("then" in error), "an error like any other, for a person who stayed");
});

test("a file that is missing while the person stays keeps its name", (t) => {
  const page = open(t);
  const error = page.fail(missing());
  assert.equal(error.message, MISSING);
  assert.ok(!("then" in error));
  page.say("beforeunload");
  // They stayed after all, or the link was a download.
  page.wait(LEAVING_MS);
  assert.equal(page.fail(missing()).message, MISSING);
  page.say("beforeunload");
  page.show(true);
  assert.equal(page.fail(missing()).message, MISSING, "back on the page");
  assert.equal(page.loads(), 1);
});

test("a page that comes back without the parts that were stopped loads again", (t) => {
  const page = open(t);
  page.say("beforeunload");
  page.show(false);
  assert.equal(page.fail(missing()).message, LEFT, "it finished loading while the person left");
  assert.equal(page.loads(), 1);
  page.show(true);
  assert.equal(page.loads(), 2);
});

test("what is not an error is left alone", (t) => {
  const page = open(t);
  page.say("beforeunload");
  assert.equal(page.fail("stopped"), "stopped");
  assert.equal(page.fail(null), null);
});
