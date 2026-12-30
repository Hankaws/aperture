/** Settings files as JSON, with or without comments, read without ever throwing. */

export function json(text: string | undefined): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text ?? "");
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * tsconfig allows comments and trailing commas; strip them before JSON.parse. Strings are kept
 * whole, and so is all that follows a string or a comment without an end: that is no JSON.
 */
export function jsonc(text: string | undefined): Record<string, unknown> | null {
  if (text === undefined) return null;
  const stripped = text
    .replace(
      /("(?:[^"\\]|\\.)*")|\/\*[\s\S]*?\*\/|\/\/.*$|((?:"|\/\*)[\s\S]*)/gm,
      (_, str: string | undefined, rest: string | undefined) => str ?? rest ?? "",
    )
    .replace(/,(\s*[}\]])/g, "$1");
  return json(stripped);
}

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
