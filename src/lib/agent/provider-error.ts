/**
 * What a model endpoint actually said. OpenRouter's own message is often
 * "Provider returned error"; the provider's words are in `error.metadata.raw`.
 */

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function fromRaw(raw: unknown, depth: number): string {
  if (depth > 3) return "";
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    try {
      return providerSaid(JSON.parse(trimmed), depth + 1) || trimmed.replace(/\s+/g, " ");
    } catch {
      return trimmed.replace(/\s+/g, " ");
    }
  }
  if (typeof raw === "object" && raw !== null) return providerSaid(raw, depth + 1);
  return "";
}

/** The useful sentence in an error body, or "" when there is none. */
export function providerSaid(body: unknown, depth = 0): string {
  if (depth > 3) return "";
  const first = Array.isArray(body) ? body[0] : body;
  if (typeof first !== "object" || first === null) return "";
  const error = (first as { error?: unknown }).error ?? first;
  if (typeof error === "string") return text(error);
  if (typeof error !== "object" || error === null) return "";
  const row = error as { message?: unknown; metadata?: unknown; detail?: unknown; title?: unknown };
  const outer = text(row.message) || text(row.detail) || text(row.title);
  const meta =
    typeof row.metadata === "object" && row.metadata !== null
      ? (row.metadata as Record<string, unknown>)
      : null;
  const reasons = Array.isArray(meta?.reasons)
    ? meta.reasons.map(text).filter(Boolean).join(", ")
    : "";
  const raw = meta ? fromRaw(meta.raw, depth) : "";
  const who = text(meta?.provider_name);
  const inner = raw || reasons;
  const detail = inner && who && !inner.includes(who) ? `${who}: ${inner}` : inner;
  if (!detail) return downHint(outer);
  if (!outer || /^provider returned error$/i.test(outer)) return downHint(detail);
  return downHint(detail === outer ? outer : `${outer}: ${detail}`);
}

/** A provider that says its function is degraded is down. Drop the function id and say so. */
function downHint(said: string): string {
  const cleaned = said.replace(/Function id '[^']+':\s*/gi, "");
  if (!/degraded function cannot be invoked/i.test(cleaned)) return cleaned;
  if (cleaned.includes("That provider is down for this model.")) return cleaned;
  const sentence = /[.!?…]$/.test(cleaned) ? cleaned : `${cleaned}.`;
  return `${sentence} That provider is down for this model. Pick another.`;
}
