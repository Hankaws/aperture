/**
 * What a failed request says in a chat. Most errors already read as a sentence; a request the
 * server's input check turned down arrives as that check's list of issues in JSON, which is
 * no use to a person, so it becomes one plain line naming the field.
 */
export function errorText(err: unknown, fallback: string): string {
  if (!(err instanceof Error) || !err.message.trim()) return fallback;
  const message = err.message.trim();
  if (!message.startsWith("[")) return message;
  let issues: unknown;
  try {
    issues = JSON.parse(message);
  } catch {
    return message;
  }
  if (!Array.isArray(issues) || !issues.every((i) => i && typeof i.message === "string"))
    return message;
  const path = (issues[0] as { path?: unknown }).path;
  const field = Array.isArray(path) && path.length ? ` (${path.join(".")})` : "";
  return `The server turned that request down${field}. Reload the page and try again.`;
}
