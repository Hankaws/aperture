import { aroundCursor } from "../security/hidden-in.ts";
import { isSecretPath } from "../security/redact.ts";

export const TAB_PREFIX_CHARS = 2400;
export const TAB_SUFFIX_CHARS = 280;

/**
 * What Tab may send a model: the text around the cursor, with keys and passwords hidden as
 * Composer's are. Null when nothing should be sent, as while someone types a password. The
 * browser asks this with much of the file, which tells more than the few lines that go.
 */
export function tabContext(
  path: string,
  prefix: unknown,
  suffix: unknown,
): { prefix: string; suffix: string } | null {
  if (isSecretPath(path)) return null;
  const before = typeof prefix === "string" ? prefix : "";
  const after = typeof suffix === "string" ? suffix : "";
  const shown = aroundCursor(before + after, before.length, path);
  if (!shown) return null;
  const context = {
    prefix: shown.before.slice(-TAB_PREFIX_CHARS),
    suffix: shown.after.slice(0, TAB_SUFFIX_CHARS),
  };
  // Of a private key that is cut off only one marker is there, and hiding it needs both: send nothing.
  return /PRIVATE KEY-----/.test(context.prefix + context.suffix) ? null : context;
}
