/**
 * Models a custom endpoint will offer in Settings. OpenRouter's list includes
 * prices, so only the ones that cost nothing are shown. Ollama and LM Studio
 * list what is installed: those are free because they run on that machine.
 */
import { normalizeCustomBase } from "./custom-endpoint.ts";

export type ListedModel = { id: string; name: string };

/** OpenRouter, a model on this machine, or some other endpoint's own list. */
export type ModelListKind = "free" | "local" | "listed";

const MAX_MODELS = 80;
const ID = /^[~A-Za-z0-9_.:@+/-]+$/;

function price(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
    return Number(value);
  return null;
}

/** Prompt, completion, and any per-request price are all zero. A missing price is not free. */
export function isFreePricing(pricing: unknown): boolean {
  if (typeof pricing !== "object" || pricing === null) return false;
  const row = pricing as Record<string, unknown>;
  const prompt = price(row.prompt);
  const completion = price(row.completion);
  if (prompt !== 0 || completion !== 0) return false;
  const request = row.request === undefined ? 0 : price(row.request);
  return request === 0;
}

export function modelListKind(base: string): ModelListKind | null {
  const normal = normalizeCustomBase(base);
  if (!normal) return null;
  const host = new URL(normal).hostname.toLowerCase();
  if (host === "openrouter.ai") return "free";
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return "local";
  return "listed";
}

function idOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  if (!id || id.length > 120 || !ID.test(id)) return null;
  return id;
}

/** The models worth offering, from an OpenAI-style `{ data: [...] }` body. */
export function modelsFrom(body: unknown, kind: ModelListKind): ListedModel[] {
  const rows =
    typeof body === "object" && body !== null && Array.isArray((body as { data?: unknown }).data)
      ? (body as { data: unknown[] }).data
      : [];
  const out: ListedModel[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const item = row as { id?: unknown; name?: unknown; pricing?: unknown };
    const id = idOf(item.id);
    if (!id || seen.has(id)) continue;
    if (kind === "free" && !isFreePricing(item.pricing)) continue;
    seen.add(id);
    const named = typeof item.name === "string" ? item.name.replace(/\s+/g, " ").trim() : "";
    out.push({ id, name: named && named.length <= 80 ? named : id });
    if (out.length >= MAX_MODELS) break;
  }
  out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return out;
}
