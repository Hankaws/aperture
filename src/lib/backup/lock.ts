/**
 * Locks a copy, in the format of the age tool (https://age-encryption.org) and with its author's
 * own package: whoever has the key opens a copy with that tool too, also when Aperture is gone.
 *
 * Only keys of its post-quantum kind are taken, `age1pq1…`. Copies lie on a server that is not
 * ours, and one that somebody kept must not become readable the day the older kind is broken.
 */
import { Decrypter, Encrypter, generateHybridIdentity, identityToRecipient } from "age-encryption";

type Bytes = ReadableStream<Uint8Array>;

function locker(key: string): Encrypter {
  if (!key.startsWith("age1pq1")) throw new Error("A key for copies begins with age1pq1.");
  const encrypter = new Encrypter();
  encrypter.addRecipient(key);
  return encrypter;
}

/** Whether this is the half of a key that locks. It opens nothing, so it can be public. */
export function canLock(key: string): boolean {
  try {
    locker(key);
    return true;
  } catch {
    return false;
  }
}

export const lock = (bytes: Bytes, key: string): Promise<Bytes> => locker(key).encrypt(bytes);
export const lockText = (text: string, key: string) => locker(key).encrypt(text);

function opener(secret: string): Decrypter {
  const decrypter = new Decrypter();
  decrypter.addIdentity(secret);
  return decrypter;
}

/** What comes out is checked piece by piece, and only the end shows that nothing is missing. */
export const unlock = (bytes: Bytes, secret: string): Promise<Bytes> =>
  opener(secret).decrypt(bytes);
export const unlockText = (bytes: Uint8Array, secret: string) =>
  opener(secret).decrypt(bytes, "text");

/** A new secret key, `AGE-SECRET-KEY-PQ-1…`, and the half of it that locks. */
export async function newKey(): Promise<{ secret: string; key: string }> {
  const secret = await generateHybridIdentity();
  return { secret, key: await identityToRecipient(secret) };
}
export const keyOf = (secret: string): Promise<string> => identityToRecipient(secret);
