/**
 * A request body as text, read no further than `maxBytes`. `request.text()`
 * buffers the whole body before a size check can run, so a caller with no
 * token could make the server hold as much as it cares to send. The same goes
 * for a reply from a server someone else runs. `onText` gets each part as it comes.
 */
export async function readCapped(
  request: Pick<Request, "headers" | "body">,
  maxBytes: number,
  onText?: (part: string) => void,
): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  const add = (part: string) => {
    if (!part) return;
    parts.push(part);
    onText?.(part);
  };
  let read = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    read += value.byteLength;
    if (read > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    add(decoder.decode(value, { stream: true }));
  }
  add(decoder.decode());
  return parts.join("");
}

/** The same for a limit in characters: one takes at most four bytes, so no body within it is cut short. */
export async function readText(
  request: Pick<Request, "headers" | "body">,
  maxChars: number,
): Promise<string | null> {
  const text = await readCapped(request, maxChars * 4);
  return text === null || text.length > maxChars ? null : text;
}
