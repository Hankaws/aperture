/**
 * User content at rest: the project, chats, memory, and job text. Same
 * AES-256-GCM box as a key. A row written before this is still plain, and
 * is read as it is; the next save seals it. A database copy without the
 * key cannot read a sealed value.
 */
import { isSealed, openSecret, sealSecret } from "./secret-box.ts";
import { secretKeys } from "./secrets.server.ts";

/** Seals text. Empty stays empty, so a column that means "none yet" still does. */
export function sealText(plain: string): string {
  if (!plain) return "";
  return sealSecret(plain, secretKeys(), "");
}

/** Opens a sealed value. Anything not sealed is returned unchanged. */
export function openText(stored: string | null | undefined): string {
  if (!stored) return "";
  if (!isSealed(stored)) return stored;
  return openSecret(stored, secretKeys()) ?? "";
}

/** A jsonb document: `{ _sealed }` or, for a row from before, the files themselves. */
export function sealFiles(files: Record<string, string>): string {
  return JSON.stringify({ _sealed: sealText(JSON.stringify(files)) });
}

export function openFiles(stored: unknown): Record<string, string> | null {
  let value = stored;
  if (typeof value === "string") {
    const text = isSealed(value) ? openText(value) : value;
    try {
      value = JSON.parse(text);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record._sealed === "string" && Object.keys(record).length === 1) {
    try {
      const files = JSON.parse(openText(record._sealed)) as unknown;
      if (!files || typeof files !== "object" || Array.isArray(files)) return null;
      return files as Record<string, string>;
    } catch {
      return null;
    }
  }
  return record as Record<string, string>;
}
