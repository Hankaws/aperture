import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { lock, newSecretKey, publicKeyOf, readPublicKey, unlock } from "./age.ts";

async function* pieces(bytes: Buffer, size: number) {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}
async function all(source: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const part of source) parts.push(part);
  return Buffer.concat(parts);
}

/** Made with age-keygen 1.1.1 for this test alone. */
const KNOWN = {
  secret: `AGE-SECRET-${"KEY-1"}CYU0XNJM4USHMRX7KLVMX2KRU6JQS7QKC7TTRHYJ8J4YWALU2F8SKC2WRZ`,
  public: "age1lskh3f0j6dmsld5dnz64778mg5a96j4mud45w5ahsz55w85v8e0q88yahq",
};
/** Locked with age 1.1.1 for two keys: somebody else's first, then the one above. */
const LOCKED = Buffer.from(
  "YWdlLWVuY3J5cHRpb24ub3JnL3YxCi0+IFgyNTUxOSB3cnlFZmlqdGV5Nk9MVGRpdG9VYUlCNm1URFJQcFdqTGRQdXlKRE54b2d3" +
    "CmNnN3VSQXpFS1VpSjllaDJoQXlsK0ErQllVY3NHQ2pMdWJWUXJOcGREY1kKLT4gWDI1NTE5IGlXZlQxMXV5Nm5jWE1qVytSUC9i" +
    "bWtzM3lHbklhelkrYlNwYUUrWmg3VjgKbUpoUnMrcnBGcGxLTndqWlV2TkxKTWN4bWZleVB2M0NwVXc4YUllcVFrbwotLS0gZW5r" +
    "WHdrbUNLTTA2M0ZJTDdGblRiak5QN3hFUGU2bHJ1Tk1UTHZoT1Ftawqz2xCgGlSRTIcci9iSIRRYGiQymmbaUCAUW1qRSimTsnya" +
    "Ue8fTP/fLnm53J2huawz2Qn59ZgxzHyMJThgfA53fR7lxTVKOwpc5v0=",
  "base64",
);

test("a file of the standard age tool opens, also when others may open it too", async () => {
  for (const size of [1, 100, 4096])
    assert.equal(
      (await all(unlock(pieces(LOCKED, size), KNOWN.secret))).toString(),
      "Locked with age 1.1.1, opened by Aperture.\n",
    );
});

test("keys are written as age-keygen writes them, and a typing mistake is noticed", () => {
  assert.equal(publicKeyOf(KNOWN.secret), KNOWN.public);
  assert.equal(publicKeyOf(`  ${KNOWN.secret.toLowerCase()}\n`), KNOWN.public);
  const made = newSecretKey();
  assert.match(made, /^AGE-SECRET-KEY-1[A-Z0-9]{58}$/);
  assert.notEqual(made, newSecretKey());
  assert.match(publicKeyOf(made), /^age1[a-z0-9]{58}$/);

  assert.equal(readPublicKey(KNOWN.public)?.length, 32);
  const [first, ...rest] = KNOWN.public.slice(4);
  for (const wrong of [
    "",
    "age1",
    made,
    `${KNOWN.public}q`,
    KNOWN.public.slice(0, -1),
    KNOWN.public.replace("age1", "Age1"),
    `age1${[rest[0], first, ...rest.slice(1)].join("")}`,
  ])
    assert.equal(readPublicKey(wrong), null, wrong);
  assert.throws(() => publicKeyOf(KNOWN.public), /not an age key/);
});

test("what is locked opens again, whatever its size and however it comes in", async () => {
  const PIECE = 64 * 1024;
  for (const size of [0, 1, PIECE - 1, PIECE, PIECE + 1, 2 * PIECE, 200_000]) {
    const plain = randomBytes(size);
    for (const at of [997, PIECE, size + 1]) {
      const locked = await all(lock(pieces(plain, at), KNOWN.public));
      const opened = await all(unlock(pieces(locked, at), KNOWN.secret));
      assert.ok(opened.equals(plain), `${size} bytes, ${at} at a time`);
    }
  }
});

test("a file that is damaged, cut short, longer or for another key does not open", async () => {
  const locked = await all(lock(pieces(randomBytes(150_000), 9000), KNOWN.public));
  const open = (bytes: Buffer, key = KNOWN.secret) => all(unlock(pieces(bytes, 50_000), key));
  for (let at = 0; at < locked.length; at += 1009) {
    const damaged = Buffer.from(locked);
    damaged[at]! ^= 1;
    await assert.rejects(open(damaged), `one bit off at ${at}`);
  }
  const piece = 64 * 1024 + 16;
  const start = locked.length - 150_000 - 3 * 16;
  for (const length of [0, 20, 150, start, start + piece, start + 2 * piece, locked.length - 1])
    await assert.rejects(open(locked.subarray(0, length)), `cut after ${length}`);
  await assert.rejects(open(Buffer.concat([locked, Buffer.from("x")])), /damaged/);
  await assert.rejects(open(locked, newSecretKey()), /This key does not open this file/);
  await assert.rejects(open(Buffer.from("a page that says no")), /not a file that age locked/);
});
