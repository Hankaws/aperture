import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";
import type { Query } from "../security/reencrypt.ts";
import { readCopy, type CopyEnd } from "./copy.ts";
import { newKey, unlock } from "./lock.ts";
import { RECEIPT_BYTES, sentCopy, type Receipt } from "./send.server.ts";

process.env.BETTER_AUTH_SECRET ||= "a-secret-only-for-this-test-0123456789";
const { secret, key } = await newKey();
const about = { version: "9.9.9-long-name.of-a.version", site: "https://a.example", key };

/** A database with two accounts and this many projects, each about 6 kB that no packing makes small. */
function site(projects: number, breaksAt = Infinity) {
  const log: string[] = [];
  let left = 0;
  let table = "";
  const query: Query = async (text) => {
    const what = text.split(" ")[0]!;
    if (what !== "fetch") log.push(what);
    if (text.includes("_migrations")) return [{ name: "0001_auth.sql" }];
    if (what === "declare") {
      table = /from public\."(\w+)"/.exec(text)![1]!;
      left = table === "user" ? 2 : table === "user_projects" ? projects : 0;
    }
    if (what !== "fetch") return [];
    const many = Math.min(left, Number(text.split(" ")[1]));
    left -= many;
    if (table === "user_projects" && projects - left > breaksAt)
      throw new Error("the connection is gone");
    return Array.from({ length: many }, () => ({
      row: { id: randomBytes(3000).toString("hex") },
    }));
  };
  const connect = async () => ({ query, release: () => void log.push("release") });
  return { log, connect };
}

const bytesOf = async (stream: ReadableStream<Uint8Array>) =>
  Buffer.from(await new Response(stream as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer());

test("a copy ends with a receipt in the open, and is whole before it", async () => {
  let noted = 0;
  const { log, connect } = site(400);
  const all = await bytesOf(await sentCopy(connect, about, async () => void (noted += 1)));
  const receipt = JSON.parse(all.subarray(-RECEIPT_BYTES).toString()) as Receipt;
  const copy = all.subarray(0, -RECEIPT_BYTES);
  assert.deepEqual(
    [receipt.whole, receipt.version, receipt.accounts, receipt.projects, receipt.unreadable],
    [true, about.version, 2, 400, 0],
  );
  assert.equal(receipt.bytes, copy.length);
  assert.equal(receipt.sha256, createHash("sha256").update(copy).digest("hex"));

  const gunzip = new DecompressionStream("gzip") as ReadableWritablePair<Uint8Array, Uint8Array>;
  const opened = (await unlock(new Blob([copy]).stream(), secret)).pipeThrough(gunzip);
  const lines = readCopy(
    (async function* () {
      yield await bytesOf(opened);
    })(),
  );
  let rows = 0;
  for (;;) {
    const { done, value } = await lines.next();
    if (done) {
      assert.equal((value as CopyEnd).rows.user_projects, 400);
      break;
    }
    if ("table" in value) rows += 1;
  }
  assert.equal(rows, 402);
  assert.deepEqual([noted, log.slice(-2)], [1, ["rollback", "release"]]);
});

test("when the other side hangs up, the transaction ends before its connection goes back", async () => {
  let noted = 0;
  const { log, connect } = site(5_000);
  const reader = (await sentCopy(connect, about, async () => void (noted += 1))).getReader();
  await reader.read();
  await reader.cancel();
  // The word reaches the database through every part of the stream.
  while (!log.includes("release")) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([noted, log.slice(-3)], [0, ["declare", "rollback", "release"]]);
});

test("a slow reader slows the reading down, so a large copy does not fill the memory", async () => {
  const { log, connect } = site(20_000);
  const reader = (await sentCopy(connect, about)).getReader();
  for (let pieces = 0; pieces < 5; pieces += 1) {
    await reader.read();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  // Projects are about in the middle of the tables: it is still reading them.
  assert.equal(log.at(-1), "declare");
  await reader.cancel();
});

test("a copy that breaks off has no receipt, and is not noted as made", async () => {
  let noted = 0;
  const { log, connect } = site(400, 300);
  const sent = await sentCopy(connect, about, async () => void (noted += 1));
  await assert.rejects(bytesOf(sent), /the connection is gone/);
  assert.deepEqual([noted, log.slice(-2)], [0, ["rollback", "release"]]);
});

test("the receipt has room for the largest numbers", () => {
  const receipt: Receipt = {
    whole: true,
    made: new Date().toISOString(),
    version: "9".repeat(60),
    bytes: Number.MAX_SAFE_INTEGER,
    sha256: "f".repeat(64),
    accounts: Number.MAX_SAFE_INTEGER,
    projects: Number.MAX_SAFE_INTEGER,
    unreadable: Number.MAX_SAFE_INTEGER,
  };
  assert.ok(JSON.stringify(receipt).length < RECEIPT_BYTES);
});
