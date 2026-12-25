import assert from "node:assert/strict";
import { test } from "node:test";
import { createAccountReader } from "./account-reader.ts";

type Account = { plan: string };
type Answer = { resolve: (account: Account) => void; reject: (error: Error) => void };

const settled = () => new Promise((done) => setTimeout(done, 0));
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function setUp(retryMs: number[] = [60_000]) {
  const asked: Answer[] = [];
  const notes: Array<Account | null> = [];
  const reader = createAccountReader<Account>({
    read: () => new Promise<Account>((resolve, reject) => asked.push({ resolve, reject })),
    note: (account) => notes.push(account),
    retryMs,
  });
  const leave = reader.subscribe(() => {});
  return { asked, notes, reader, leave };
}

test("parts of the page that come up together share one read", async () => {
  const { asked, reader } = setUp();
  for (let part = 0; part < 6; part++) reader.open("ada");
  assert.equal(asked.length, 1);
  asked[0]!.resolve({ plan: "pro" });
  await settled();
  assert.deepEqual(reader.state(), {
    userId: "ada",
    account: { plan: "pro" },
    loading: false,
    failed: null,
  });
});

test("a first read without an answer is tried again by itself", async (t) => {
  const { asked, reader, leave } = setUp([5]);
  t.after(leave);
  reader.open("ada");
  asked[0]!.reject(new Error("fetch failed"));
  await settled();
  assert.equal(reader.state().failed, "no-answer");
  await pause(30);
  assert.equal(asked.length, 2);
  asked[1]!.resolve({ plan: "pro" });
  await settled();
  assert.deepEqual(reader.state().account, { plan: "pro" });
  assert.equal(reader.state().failed, null);
});

test("a later read without an answer keeps the account on the page", async (t) => {
  const { asked, reader, notes, leave } = setUp();
  t.after(leave);
  reader.open("ada");
  asked[0]!.resolve({ plan: "pro" });
  await settled();
  const answer = reader.refresh();
  asked[1]!.reject(new Error("fetch failed"));
  assert.equal(await answer, null);
  assert.deepEqual(reader.state().account, { plan: "pro" });
  assert.deepEqual(notes, [{ plan: "pro" }]);
});

test("being online again doesn't wait for the pause, and starts nothing without a failure", async (t) => {
  const { asked, reader, leave } = setUp();
  t.after(leave);
  reader.open("ada");
  asked[0]!.reject(new Error("fetch failed"));
  await settled();
  reader.online();
  assert.equal(asked.length, 2);
  asked[1]!.resolve({ plan: "pro" });
  await settled();
  reader.online();
  assert.equal(asked.length, 2);
});

test("nobody is asked for the account once no part of the page shows it", async () => {
  const { asked, reader, leave } = setUp([5]);
  reader.open("ada");
  asked[0]!.reject(new Error("fetch failed"));
  await settled();
  leave();
  await pause(30);
  assert.equal(asked.length, 1);
});

test("signed out elsewhere, the account leaves the page and isn't asked for again", async (t) => {
  const { asked, reader, notes, leave } = setUp([5]);
  t.after(leave);
  reader.open("ada");
  asked[0]!.resolve({ plan: "pro" });
  await settled();
  void reader.refresh();
  asked[1]!.reject(new Error("Unauthorized"));
  await settled();
  assert.equal(reader.state().account, null);
  assert.equal(reader.state().failed, "signed-out");
  assert.equal(notes.at(-1), null);
  reader.online();
  await pause(30);
  assert.equal(asked.length, 2);
});

test("an answer for the person before never shows for the next one", async (t) => {
  const { asked, reader, leave } = setUp();
  t.after(leave);
  reader.open("ada");
  reader.open("bob");
  assert.equal(asked.length, 2);
  asked[1]!.resolve({ plan: "hobby" });
  await settled();
  asked[0]!.resolve({ plan: "team" });
  await settled();
  assert.equal(reader.state().userId, "bob");
  assert.deepEqual(reader.state().account, { plan: "hobby" });
  reader.open(null);
  assert.equal(reader.state().account, null);
  assert.equal(asked.length, 2);
});

test("an answer from before a change here doesn't undo the change", async (t) => {
  const { asked, reader, leave } = setUp();
  t.after(leave);
  reader.open("ada");
  asked[0]!.resolve({ plan: "hobby" });
  await settled();
  const late = reader.refresh();
  reader.set({ plan: "pro" });
  asked[1]!.resolve({ plan: "hobby" });
  assert.deepEqual(await late, { plan: "pro" });
  assert.deepEqual(reader.state().account, { plan: "pro" });
});

test("a refresh during a read asks once more, because that answer can be too old", async (t) => {
  const { asked, reader, leave } = setUp();
  t.after(leave);
  reader.open("ada");
  const first = reader.refresh();
  const second = reader.refresh();
  assert.equal(asked.length, 1);
  asked[0]!.resolve({ plan: "hobby" });
  await settled();
  assert.equal(asked.length, 2);
  asked[1]!.resolve({ plan: "pro" });
  assert.deepEqual(await first, { plan: "pro" });
  assert.deepEqual(await second, { plan: "pro" });
});

test("the same account stays the same object", async (t) => {
  const { asked, reader, leave } = setUp();
  t.after(leave);
  reader.open("ada");
  asked[0]!.resolve({ plan: "pro" });
  await settled();
  const before = reader.state().account;
  void reader.refresh();
  asked[1]!.resolve({ plan: "pro" });
  await settled();
  assert.equal(reader.state().account, before);
});
