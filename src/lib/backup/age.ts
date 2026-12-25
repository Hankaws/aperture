/**
 * The age file format (age-encryption.org/v1, https://c2sp.org/age) for one X25519 key: what locks
 * a backup. A known format on purpose: whoever holds the key opens a backup with any age tool, also
 * when Aperture is gone. The ciphers are Node's; only the format around them is written out here.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
  type KeyObject,
} from "node:crypto";

const VERSION = "age-encryption.org/v1";
const CIPHER = "chacha20-poly1305";
const TAG = { authTagLength: 16 };
/** Plain bytes in every piece but the last. */
const PIECE = 64 * 1024;
const MAX_HEADER = 64 * 1024;

const NOT_LOCKED = "This is not a file that age locked.";
const WRONG_KEY = "This key does not open this file.";
const DAMAGED = "The file is damaged, or its end is missing.";

// Bech32 (BIP 173), how age writes its keys.
const LETTERS = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const STEPS = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values: readonly number[]): number {
  let sum = 1;
  for (const value of values) {
    const top = sum >>> 25;
    sum = ((sum & 0x1ffffff) << 5) ^ value;
    STEPS.forEach((step, i) => {
      if ((top >>> i) & 1) sum ^= step;
    });
  }
  return sum;
}

const spread = (prefix: string) => {
  const codes = [...prefix].map((letter) => letter.charCodeAt(0));
  return [...codes.map((code) => code >> 5), 0, ...codes.map((code) => code & 31)];
};

/** Cuts bits into groups of another size; null when what is left over is not empty padding. */
function regroup(values: Iterable<number>, from: number, to: number, pad: boolean) {
  const out: number[] = [];
  let held = 0;
  let bits = 0;
  for (const value of values) {
    held = ((held << from) | value) & 0xfff;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((held >> bits) & ((1 << to) - 1));
    }
  }
  const rest = (held << (to - bits)) & ((1 << to) - 1);
  if (pad) return bits > 0 ? [...out, rest] : out;
  return bits >= from || rest !== 0 ? null : out;
}

function encode(prefix: string, bytes: Uint8Array): string {
  const words = regroup(bytes, 8, 5, true)!;
  const mod = polymod([...spread(prefix), ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const sum = [0, 1, 2, 3, 4, 5].map((i) => (mod >>> (5 * (5 - i))) & 31);
  return `${prefix}1${[...words, ...sum].map((word) => LETTERS[word]).join("")}`;
}

/** The 32 bytes of a key with this prefix; null when it is anything else, a typing mistake included. */
function decode(prefix: string, text: string): Buffer | null {
  const lower = text.toLowerCase();
  if (text !== lower && text !== text.toUpperCase()) return null;
  if (!lower.startsWith(`${prefix}1`)) return null;
  const words = [...lower.slice(prefix.length + 1)].map((letter) => LETTERS.indexOf(letter));
  if (words.includes(-1) || polymod([...spread(prefix), ...words]) !== 1) return null;
  const bytes = regroup(words.slice(0, -6), 5, 8, false);
  return bytes?.length === 32 ? Buffer.from(bytes) : null;
}

const PUBLIC = "age";
const SECRET = "age-secret-key-";

/** Node takes a bare private key only inside this wrapping (PKCS #8, RFC 8410). */
const WRAPPING = Buffer.from("302e020100300506032b656e04220420", "hex");

const privateKey = (bytes: Buffer) =>
  createPrivateKey({ key: Buffer.concat([WRAPPING, bytes]), format: "der", type: "pkcs8" });
const publicKey = (bytes: Buffer) =>
  createPublicKey({
    key: { kty: "OKP", crv: "X25519", x: bytes.toString("base64url") },
    format: "jwk",
  });
const bare = (key: KeyObject) => Buffer.from(key.export({ format: "jwk" }).x!, "base64url");

/** The key that locks, `age1…`. It opens nothing, so it can be public. Null when it is not one. */
export function readPublicKey(text: string): Buffer | null {
  return decode(PUBLIC, text.trim());
}

function readSecretKey(text: string): Buffer {
  const bytes = decode(SECRET, text.trim());
  if (!bytes) throw new Error("This is not an age key. One begins with AGE-SECRET-KEY-1.");
  return bytes;
}

/** The key that locks for whoever holds this secret one. */
export function publicKeyOf(secret: string): string {
  return encode(PUBLIC, bare(createPublicKey(privateKey(readSecretKey(secret)))));
}

/** A new secret key, `AGE-SECRET-KEY-1…`, like age-keygen's. */
export function newSecretKey(): string {
  return encode(SECRET, randomBytes(32)).toUpperCase();
}

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/=+$/, "");
/** Strict, as age asks: only the one spelling that `base64` writes. */
function fromBase64(text: string): Buffer | null {
  const bytes = Buffer.from(text, "base64");
  return base64(bytes) === text ? bytes : null;
}

const derive = (from: Uint8Array, salt: Uint8Array, info: string) =>
  Buffer.from(hkdfSync("sha256", from, salt, info, 32));

function seal(key: Buffer, nonce: Buffer, plain: Uint8Array): Buffer {
  const cipher = createCipheriv(CIPHER, key, nonce, TAG);
  return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

function open(key: Buffer, nonce: Buffer, sealed: Buffer): Buffer | null {
  if (sealed.length < 16) return null;
  const decipher = createDecipheriv(CIPHER, key, nonce, TAG);
  decipher.setAuthTag(sealed.subarray(-16));
  try {
    return Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
  } catch {
    return null;
  }
}

/** The key that carries the file's own key to one reader. */
function carrier(ours: KeyObject, theirs: KeyObject, share: Buffer, reader: Buffer): Buffer {
  const shared = diffieHellman({ privateKey: ours, publicKey: theirs });
  if (shared.every((byte) => byte === 0)) throw new Error(NOT_LOCKED);
  return derive(shared, Buffer.concat([share, reader]), `${VERSION}/X25519`);
}

const NO_NONCE = Buffer.alloc(12);
const NO_SALT = Buffer.alloc(0);

const headerMac = (fileKey: Buffer, header: string) =>
  createHmac("sha256", derive(fileKey, NO_SALT, "header"))
    .update(header)
    .digest();

/** Pieces are counted, and the last one says so: none can be moved, left out or cut off unnoticed. */
function pieceNonce(n: number, last: boolean): Buffer {
  const nonce = Buffer.alloc(12);
  nonce.writeUIntBE(n, 5, 6);
  nonce[11] = last ? 1 : 0;
  return nonce;
}

/** Locks bytes as they come, for whoever holds the secret key that belongs to `to`. */
export async function* lock(
  source: AsyncIterable<Uint8Array>,
  to: string,
): AsyncGenerator<Buffer, void, undefined> {
  const reader = readPublicKey(to);
  if (!reader) throw new Error("This is not a public age key. One begins with age1.");
  const fileKey = randomBytes(16);
  const once = generateKeyPairSync("x25519");
  const share = bare(once.publicKey);
  const carried = seal(
    carrier(once.privateKey, publicKey(reader), share, reader),
    NO_NONCE,
    fileKey,
  );
  const header = `${VERSION}\n-> X25519 ${base64(share)}\n${base64(carried)}\n---`;
  const nonce = randomBytes(16);
  yield Buffer.concat([
    Buffer.from(`${header} ${base64(headerMac(fileKey, header))}\n`, "latin1"),
    nonce,
  ]);

  const key = derive(fileKey, nonce, "payload");
  let held: Buffer = Buffer.alloc(0);
  let n = 0;
  for await (const bytes of source) {
    held = Buffer.concat([held, bytes]);
    // One whole piece stays back until more has come, as it could be the last.
    while (held.length > PIECE) {
      yield seal(key, pieceNonce(n++, false), held.subarray(0, PIECE));
      held = held.subarray(PIECE);
    }
  }
  yield seal(key, pieceNonce(n, true), held);
}

/** The file's own key, out of the stanzas at its top. */
function fileKeyFrom(header: string, secret: Buffer): Buffer {
  const [top, ...lines] = header.split("\n");
  if (top !== VERSION) throw new Error(NOT_LOCKED);
  const ours = privateKey(secret);
  const reader = bare(createPublicKey(ours));
  for (let i = 0; i < lines.length;) {
    const [arrow, kind, ...rest] = lines[i++]!.split(" ");
    if (arrow !== "->") break;
    let body = "";
    for (let line = "x".repeat(64); line.length === 64; body += line) line = lines[i++] ?? "";
    const share = kind === "X25519" && rest.length === 1 ? fromBase64(rest[0]!) : null;
    const carried = share?.length === 32 ? fromBase64(body) : null;
    if (!share || carried?.length !== 32) continue;
    const fileKey = open(carrier(ours, publicKey(share), share, reader), NO_NONCE, carried);
    if (fileKey) return fileKey;
  }
  throw new Error(WRONG_KEY);
}

/**
 * Opens a locked file. Every piece is checked before it is passed on, but only the end shows that
 * nothing is missing: act on what comes out once this has ended without an error.
 */
export async function* unlock(
  source: AsyncIterable<Uint8Array>,
  secret: string,
): AsyncGenerator<Buffer, void, undefined> {
  const secretBytes = readSecretKey(secret);
  const parts = source[Symbol.asyncIterator]();
  let held: Buffer = Buffer.alloc(0);
  const more = async () => {
    const next = await parts.next();
    if (!next.done) held = Buffer.concat([held, next.value]);
    return !next.done;
  };
  try {
    let end = -1;
    for (;;) {
      const mark = held.indexOf("\n---");
      end = mark < 0 ? -1 : held.indexOf("\n", mark + 1);
      if (end >= 0) break;
      if (held.length > MAX_HEADER || !(await more())) throw new Error(NOT_LOCKED);
    }
    const [header, mac] = held
      .subarray(0, end)
      .toString("latin1")
      .split(/(?<=\n---) /);
    held = held.subarray(end + 1);
    const fileKey = fileKeyFrom(header!, secretBytes);
    const said = fromBase64(mac ?? "");
    if (said?.length !== 32 || !timingSafeEqual(said, headerMac(fileKey, header!)))
      throw new Error(DAMAGED);

    while (held.length < 16) if (!(await more())) throw new Error(DAMAGED);
    const key = derive(fileKey, held.subarray(0, 16), "payload");
    held = held.subarray(16);
    for (let n = 0; ; n += 1) {
      let last = false;
      // A byte beyond a whole piece says that another one follows.
      while (!last && held.length <= PIECE + 16) last = !(await more());
      const plain = open(key, pieceNonce(n, last), held.subarray(0, PIECE + 16));
      if (!plain || (last && n > 0 && plain.length === 0)) throw new Error(DAMAGED);
      yield plain;
      if (last) return;
      held = held.subarray(PIECE + 16);
    }
  } finally {
    await parts.return?.();
  }
}
