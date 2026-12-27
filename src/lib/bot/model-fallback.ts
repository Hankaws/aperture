import { nextFor, ProviderRefusal } from "../agent/provider-failure.ts";
import { isProvider, providerShort, type ProviderId } from "../billing/plans.ts";

/** What to call a model in a sentence. A custom endpoint is named by its model. */
export function modelLabel(resolved: { provider: string; model?: string }): string {
  if (resolved.provider === "custom") return resolved.model?.trim() || "The endpoint";
  if (isProvider(resolved.provider)) return providerShort(resolved.provider);
  return resolved.provider === "hosted" ? "Grok" : resolved.provider;
}

/** Said before the answer of a model that is not the chosen one, which is null when it is gone. */
export function fallbackNote(chosen: string | null, answered: string): string {
  return chosen
    ? `${chosen} could not answer, so this is from ${answered}.`
    : `This is from ${answered}.`;
}

/**
 * Streams an answer with `note` in front of its first words, not before them: an answer
 * stopped until then says nothing.
 */
export function noteFirst(
  note: string | null,
  onText: (text: string) => void,
  signal?: AbortSignal,
): (delta: string) => void {
  let first = note ? `${note}\n\n` : "";
  return (delta) => {
    if (!delta || signal?.aborted) return;
    onText(first + delta);
    first = "";
  };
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

/**
 * Whether to offer another model: the one that was asked is down, out of reach or out of
 * credit. Not for a wrong key, which another model would only hide.
 */
export const anotherMayHelp = (error: unknown): boolean =>
  hostIsDown(error) || nextFor(error).second;

const ORDER: ProviderId[] = ["grok", "anthropic", "openai", "gemini", "deepseek"];

/**
 * Another saved key to offer: never the chosen model, and never the one that just `failed`.
 * When that was an offered one, the next in line, so that each gets its turn. DeepSeek
 * cannot see a picture.
 */
export function nextProvider(
  chosen: string | null,
  have: { has(id: ProviderId): boolean },
  images: boolean,
  failed: string | null = chosen,
): ProviderId | null {
  const after = failed === chosen ? 0 : ORDER.findIndex((id) => id === failed) + 1;
  const line = [...ORDER.slice(after), ...ORDER.slice(0, after)];
  const fits = (id: ProviderId) =>
    id !== chosen && id !== failed && have.has(id) && !(images && id === "deepseek");
  return line.find(fits) ?? null;
}
