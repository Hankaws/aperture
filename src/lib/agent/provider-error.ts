/**
 * What a model endpoint actually said. OpenRouter's own message is often
 * "Provider returned error"; the provider's words are in `error.metadata.raw`.
 */

import { isRecord } from "../guards.ts";

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** The `error` of a body; Google wraps it in a list. */
function errorIn(body: unknown): Record<string, unknown> {
  const first = Array.isArray(body) ? body[0] : body;
  if (!isRecord(first)) return {};
  return isRecord(first.error) ? first.error : first;
}

/** The names a provider gives an error, most exact first: "enforced_spend_limit_reached", "rate_limit_error". */
export function errorCodes(body: unknown): string[] {
  const { details, code, type, status } = errorIn(body);
  const exact = isRecord(details) ? details.error_code : undefined;
  return [exact, code, type, status].filter((name) => typeof name === "string");
}

/** The HTTP status an error in a 200 reply says it stands for, as OpenRouter's do. */
export function errorStatus(body: unknown): number | undefined {
  const { code } = errorIn(body);
  return typeof code === "number" && code >= 400 && code < 600 ? code : undefined;
}

/** Whole seconds to wait, which Google sends in the body and not as a Retry-After header. */
export function askedToWait(body: unknown): string | null {
  const { details } = errorIn(body);
  for (const detail of Array.isArray(details) ? details : []) {
    const delay = isRecord(detail) ? /^(\d+(?:\.\d+)?)s$/.exec(String(detail.retryDelay)) : null;
    if (delay) return String(Math.ceil(Number(delay[1])));
  }
  return null;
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
