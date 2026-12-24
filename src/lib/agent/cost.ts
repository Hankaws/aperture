/** Anthropic caches a prefix when the block is marked. The same bytes are billed once. */
export function cachedText(
  text: string,
): Array<{ type: "text"; text: string; cache_control: { type: "ephemeral" } }> {
  return [{ type: "text", text, cache_control: { type: "ephemeral" } }];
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
