import { ProviderRefusal } from "../agent/provider-failure.ts";
import { isProvider, providerShort, type ModelSource, type ProviderId } from "../billing/plans.ts";

/** What to call a model in a sentence. A custom endpoint is named by its model. */
export function modelLabel(resolved: { provider: string; model?: string }): string {
  if (resolved.provider === "custom") return resolved.model?.trim() || "The endpoint";
  if (isProvider(resolved.provider)) return providerShort(resolved.provider);
  return resolved.provider === "hosted" ? "Grok" : resolved.provider;
}

/** Said once, before the answer that a different model wrote. */
export function fallbackNote(from: string, to: string): string {
  return `${from} was busy, so this is from ${to}.`;
}

/**
 * The chosen host is down or refusing this account, not a wrong key and not
 * a request it understood and rejected. A 400 counts only when the host says
 * it is degraded or out of room.
 */
export function hostIsDown(error: unknown): boolean {
  if (error instanceof ProviderRefusal) {
    if (error.status === 401 || error.status === 402 || error.status === 403) return false;
    if (
      error.status === 404 ||
      error.status === 408 ||
      error.status === 409 ||
      error.status === 425 ||
      error.status === 429 ||
      error.status === 500 ||
      error.status === 502 ||
      error.status === 503 ||
      error.status === 504 ||
      error.status === 529
    ) {
      return true;
    }
    return error.status === 400 && /degraded|overloaded|unavailable|capacity/i.test(error.message);
  }
  if (!(error instanceof Error)) return false;
  if (/\(40[123]\)/.test(error.message)) return false;
  return /degraded|overloaded|unavailable|capacity|\(404\)|\(429\)|\(50[234]\)|\(529\)/i.test(
    error.message,
  );
}

/** Another saved key, never the one that just failed, and never a local model. */
export function nextProvider(
  current: ModelSource | string,
  have: { has(id: ProviderId): boolean },
  images: boolean,
): ProviderId | null {
  const order: ProviderId[] = ["grok", "anthropic", "openai", "gemini", "deepseek"];
  for (const id of order) {
    if (id === current) continue;
    if (!have.has(id)) continue;
    if (images && id === "deepseek") continue;
    return id;
  }
  return null;
}
