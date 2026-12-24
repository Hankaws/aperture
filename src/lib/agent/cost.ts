/** Anthropic caches a prefix when the block is marked. The same bytes are billed once. */
export function cachedText(
  text: string,
): Array<{ type: "text"; text: string; cache_control: { type: "ephemeral" } }> {
  return [{ type: "text", text, cache_control: { type: "ephemeral" } }];
}

/**
 * The most a model may write in one reply, in tokens. A project's budget sets as much aside
 * before each step. Claude and Gemini think first, and that counts too.
 */
export function replyLimit(provider: string, streaming = false): number {
  if (provider === "anthropic") return streaming ? 32000 : 16000;
  return provider === "gemini" ? 16000 : 1800;
}

/** Stop the turn once an edit is staged, unless that edit's own check is red. */
export function stagedEditSettled(results: string[]): boolean {
  const staged = results.filter((text) => text.startsWith("Edit staged"));
  return staged.length > 0 && staged.every((text) => !text.includes(" failed:"));
}

/**
 * A guess stops the turn. Sure, clean edits settle it. A red check may be repaired once, and where
 * only some of the edits went in, the model has to hear of the others: it thinks that all did.
 */
export function editTurnStop(results: string[]): "stop" | "settle" | "continue" {
  const dropped = results.some((text) => text.startsWith("Edit dropped"));
  const staged = results.filter((text) => text.startsWith("Edit staged"));
  if (dropped && staged.length === 0) return "stop";
  if (staged.length === results.length && stagedEditSettled(results)) return "settle";
  return "continue";
}
