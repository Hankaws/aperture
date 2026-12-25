type Body = Pick<Request, "headers" | "body">;

/** Hands over the body part by part; false once it turns out to be more than `maxBytes`. */
async function readParts(
  request: Body,
  maxBytes: number,
  onPart: (part: Uint8Array<ArrayBuffer>) => void,
): Promise<boolean> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return false;
  if (!request.body) return true;
  const reader = request.body.getReader();
  let read = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return true;
    read += value.byteLength;
    if (read > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return false;
    }
    onPart(value);
  }
}

/**
 * A request body as text, read no further than `maxBytes`. `request.text()`
 * buffers the whole body before a size check can run, so a caller with no
 * token could make the server hold as much as it cares to send. The same goes
 * for a reply from a server someone else runs. `onText` gets each part as it comes.
 */
export async function readCapped(
  request: Body,
  maxBytes: number,
  onText?: (part: string) => void,
): Promise<string | null> {
  const decoder = new TextDecoder();
  const parts: string[] = [];
  const add = (part: string) => {
    if (!part) return;
    parts.push(part);
    onText?.(part);
  };
  const whole = await readParts(request, maxBytes, (part) =>
    add(decoder.decode(part, { stream: true })),
  );
  if (!whole) return null;
  add(decoder.decode());
  return parts.join("");
}

/** The same for a body that is not text. */
export async function readBytes(
  request: Body,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const whole = await readParts(request, maxBytes, (part) => parts.push(part));
  return whole ? new Uint8Array(await new Blob(parts).arrayBuffer()) : null;
}

/** The same for a limit in characters: one takes at most four bytes, so no body within it is cut short. */
export async function readText(request: Body, maxChars: number): Promise<string | null> {
  const text = await readCapped(request, maxChars * 4);
  return text === null || text.length > maxChars ? null : text;
}
