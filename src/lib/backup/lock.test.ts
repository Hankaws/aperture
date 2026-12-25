import assert from "node:assert/strict";
import test from "node:test";
import { canLock, keyOf, lock, lockText, newKey, unlock, unlockText } from "./lock.ts";

// Made with the age tool itself (v1.3.2): age -R public-half.txt -o made.age text.txt
const OTHERS_SECRET = [
  "AGE",
  "SECRET",
  "KEY",
  "PQ",
  "1U52FJ7C3YYCMVLWMS5TW3JY0WDUE4WND5S3AFTTZHLGKN9T7VX0QPMQL98",
].join("-");
const OTHERS_FILE = `
YWdlLWVuY3J5cHRpb24ub3JnL3YxCi0+IG1sa2VtNzY4eDI1NTE5IER6OEJVN3QzMVg1emsvQzZXQytrenhiZzVOTW5xeDRo
MHlZdFdtU0V0WkNNNEI4RGN4dDFiWmg3QytFamNtZ3ZzOTlnWDhnQ25QNjhVNnBZdmthNWdhdWR0cXk0K21vY1ZYZ2tVcG5i
NmFibGhKUktMTzlHMGE0bzMxSlJQdzJIRFFnWVdyQUZVOVExNHpYZ09uQjMwdnZ3d1ZBVWVkYWVqTExrN0ZIUEQwa2podU1z
ajRheC8ya3JxeHBZOVNlRWVMdERaS09Lc2Q0MXJJanpWazE4TExYUTQySVJRMUZnb1RWUW5zSDBYY2hQKy9BVmtKSXc5RXdi
bTAxa01tR2xiZExUMzBUdUpVb2RsY25RdnFDV1RsS0FjVFdwNUZVZmFKQlB0cmJldUtqT1h2b1dhR2xHcVpnSy9WV1NUTmg2
YnY0cFZFZk82UzQ2RW1RL2UzeGhzbHBDb21wS1FDbitkWFl0czJFL2ZFbjA5WHRkbDJJMlN2L0NjQWd3eHhLVGp0UUxSNi9O
cERLUHhhQ2c4cU12T0p0QVNRbnltaTZvNk5FeU1kc3ZSNmgwN3pVOWUxS1FJZ20ySm9JaVdWOUF4WFordDNQa01NV1ZEbnBr
Ti94M09nL21SeFF3T01RLysvWjBqMGdsQkpGUTduSVl6bDl5QktRZElYTkN0enBzNG92V0JoNm8zWk9NYU40Z28zSGNDcDh4
elF4NVVLRWFVNVBIWDFGdC9QYjRLUGhHVVpURkluUmpuMGFsaDBLUUJ5ejY3QWlJdmErS25EUkx0RUt3YWJvTVhhTm14YTJX
K0ZNaHAwaEFWU3FIZ09aNitTN05HKzVUNFQ4bEJ4cUZPQkJrRVNYbkxsOEpleVBYcmZob3BjbXU2ODNQY2kvaW54ZldSU0la
VVBTVEhaVk5nUmVrOEQ3aFVjcjE1Zm9mMUhLWElETS9najR4TGNUNktPT1FmaDBlSFdkSEgwbk5OcWc5ODRTVHR4cFVYS3Ar
UDdoeFFDdGI2bkMwaHovMzJXMUZKM3UvcEVadlgxQW1jdEJYOVVibmhmMGt5bzhtR2UwUWhad1FUWlJQRWxnUTdXMlA2VHlE
Sk5VMjgrdkExcjNaK3FYWDJLNlNQRmtPNEtsVm44QnRONC9telJCWEZxR3Z3MENWYklKdEx2KzY5YU8wV0U3NmFWRUdrc0RL
bEdaN2tDZktUTXh5TzVlbGppMGwvSDBZRWxnbVBpalV1ek9NWWRJNzBWdld1RG9PKzYyYmppY280N3FZakdramg4VDZRKzhm
dy9DdVFJYUtueklHTU9NSEdLZTdlb0tNQk0zTWh0bC9iNG9CRzd3ZkhJdlFqZThRaHg3UHVsWlRiZ3JIaEppWERnQUN5b1hz
bUZLMHRFK2xIUXJ0d1NZWWJqM0ZHNUJBaWxCbG9wR0IxUHBjMDVUaTBsNzVGZFd4VnhGUjZKdksxT2J2S3FkVVJmc3hkZXpm
N3VrOENpOXR1QVcxR0c4Rm5xb0VYMTI4S0lwd3NlaWFTRHN5ZWQ5RkJCOUxidDg0VWFuRHBQK2RHOHpaa01GaWpVdS8xd0px
dmkxNWJlR3N4MG5GSXlMLzVIdGFBcGpZczNVVzBlTHFCdWlYSXV4cnVDT3Q1MmY1dmNzU0JWYk9PS2RXTzVBVFJUUnNDbTZ0
YXZXa3VTZ3gyUFZBdGMvYnU4MTcyaVgzcHBMTk5MWmwveVU2SU1LWG05UGVOUm96ODRvYkNWY0hFWmdENHdqT05XRnZQcGJX
MWtyNE5YbUNaM2V1elQ5UUdjV0FrK3BuTU5aRmZNcHhiWk9OMzU5Qit0cFh0NG92NHBJYms3RG9TVUFQOEpaMWFMVlBtWHc0
LzliUStNK0JiSWpQUmdzTzdLN213THdQMnc4dHhrbVJlNzhDcU53MVd4emd1K0xndjJFNGFDZjNnYzRZVU1rUG4xSTluRXVs
UWRQYVpmYUVpTS9mQXJCZmxyQ2NhUQphTm9UUzJHSzR4T2lCajBQSDNhVFpOdUJkRW84aUs3eHBqYjhJclZCLzR3Ci0tLSBz
TjA4aUh0OVViWTgrT1NiSk15a2tTQXNXT1E4SFFIV1hYazJ0Qk10b2FvCoD7OyAZ7XkG+KtpYBtV7U26sJh5riOGmse7C608
spgTREL7DZDn/OUxpoABS1wgmF5l60I0ktMUvpXnwp6yxXYnfayR+64JDNDW3yk=`;

const { secret, key } = await newKey();

const streamOf = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>]).stream();
const bytesOf = async (stream: ReadableStream<Uint8Array>) =>
  new Uint8Array(
    await new Response(stream as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer(),
  );

test("what the age tool locked opens here", async () => {
  const made = Buffer.from(OTHERS_FILE, "base64");
  assert.equal(await unlockText(made, OTHERS_SECRET), "Locked by the age tool, v1.3.2. “ünï”\n");
});

test("what is locked opens with its own key, whatever its length", async () => {
  // The format cuts its content into pieces of 64 KiB.
  for (const length of [0, 1, 65_536, 65_537, 300_000]) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 7) % 251);
    const locked = await bytesOf(await lock(streamOf(bytes), key));
    assert.deepEqual(await bytesOf(await unlock(streamOf(locked), secret)), bytes);
  }
  assert.equal(await unlockText(await lockText("a pass", key), secret), "a pass");
  assert.equal(await keyOf(secret), key);
});

test("another key does not open it", async () => {
  const other = await newKey();
  await assert.rejects(unlockText(await lockText("a pass", key), other.secret), /no identity/);
});

test("a changed, cut or longer file does not pass for the copy", async () => {
  const locked = await bytesOf(await lock(streamOf(new Uint8Array(200_000).fill(7)), key));
  const refused = (bytes: Uint8Array, what: string) =>
    assert.rejects(async () => bytesOf(await unlock(streamOf(bytes), secret)), what);
  for (const at of [40, 900, locked.length - 150_000, locked.length - 1]) {
    const changed = locked.slice();
    changed[at]! ^= 1;
    await refused(changed, `changed at ${at}`);
  }
  // Also where one piece ends and the next begins.
  const head = locked.length - (200_000 + 4 * 16);
  for (const end of [100, head, head + 65_552, head + 2 * 65_552, locked.length - 1])
    await refused(locked.slice(0, end), `cut at ${end}`);
  await refused(Uint8Array.from([...locked, 0]), "longer");
});

test("only the half of a key that locks is taken, and only of the kind that lasts", async () => {
  assert.equal(canLock(key), true);
  // One mistyped letter does not lock copies for a key that nobody has.
  const swapped = key.slice(0, 500) + (key[500] === "q" ? "p" : "q") + key.slice(501);
  assert.equal(canLock(swapped), false);
  assert.equal(canLock(key.slice(0, -1)), false);
  assert.equal(canLock(""), false);
  assert.equal(canLock(secret), false);
  const { generateX25519Identity, identityToRecipient } = await import("age-encryption");
  assert.equal(canLock(await identityToRecipient(await generateX25519Identity())), false);
});
