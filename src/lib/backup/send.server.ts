/**
 * A copy on its way to where it is kept: packed, locked, and followed by a receipt in the open.
 * The other side has no key, so only the receipt tells it that everything has arrived.
 */
import { createHash } from "node:crypto";
import { copyLines, type Connect, type CopyEnd } from "./copy.ts";
import { lock } from "./lock.ts";

/** The receipt is JSON filled up with spaces to this many bytes, so that it can be cut off again. */
export const RECEIPT_BYTES = 512;

export type Receipt = {
  whole: true;
  made: string;
  version: string;
  /** Of the locked file before the receipt. */
  bytes: number;
  sha256: string;
  accounts: number;
  projects: number;
  /** Values that the site could not open itself, so nobody can. */
  unreadable: number;
};

/** Characters handed on at once: a row alone would mean a step through every part below. */
const PART = 1 << 18;

function streamed(parts: AsyncGenerator<string, void, undefined>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await parts.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value));
    },
    // Whoever was reading has gone: the generator ends its transaction.
    async cancel() {
      await parts.return();
    },
  });
}

/** `sent` is called once all of it has gone out. */
export async function sentCopy(
  connect: Connect,
  about: { version: string; site: string; key: string },
  sent?: () => Promise<void>,
): Promise<ReadableStream<Uint8Array>> {
  const { version, site, key } = about;
  const made = new Date().toISOString();
  let end: CopyEnd | undefined;

  async function* parts() {
    let part = "";
    let last = "";
    for await (const line of copyLines(connect, { made, version, site })) {
      last = line;
      part += line;
      if (part.length < PART) continue;
      yield part;
      part = "";
    }
    end = JSON.parse(last) as CopyEnd;
    if (part) yield part;
  }

  // Its types ask for a pipe that hands on what it takes; this one takes more kinds than it gives.
  const gzip = new CompressionStream("gzip") as ReadableWritablePair<Uint8Array, Uint8Array>;
  const hash = createHash("sha256");
  let bytes = 0;
  return (await lock(streamed(parts()).pipeThrough(gzip), key)).pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(piece, controller) {
        hash.update(piece);
        bytes += piece.length;
        controller.enqueue(piece);
      },
      async flush(controller) {
        const receipt: Receipt = {
          whole: true,
          made,
          version,
          bytes,
          sha256: hash.digest("hex"),
          accounts: end!.rows.user!,
          projects: end!.rows.user_projects!,
          unreadable: end!.unreadable,
        };
        controller.enqueue(Buffer.from(JSON.stringify(receipt).padEnd(RECEIPT_BYTES)));
        await sent?.();
      },
    }),
  );
}
