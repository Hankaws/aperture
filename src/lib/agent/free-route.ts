/**
 * A free OpenRouter model whose provider is down (NVIDIA answering DEGRADED)
 * should not fail the turn. Ask for that model first, then OpenRouter's free
 * router. If the dead provider is still chosen, ask again without it.
 */

export const FREE_ROUTER = "openrouter/free";

export function isOpenRouter(base: string | undefined): boolean {
  try {
    return new URL(base ?? "").hostname.toLowerCase() === "openrouter.ai";
  } catch {
    return false;
  }
}

export function isFreeModel(model: string): boolean {
  return model === FREE_ROUTER || model.endsWith(":free");
}

/** Fields to add so OpenRouter tries the free router when this model errors. */
export function freeRoute(base: string | undefined, model: string): { models: string[] } | null {
  if (!isOpenRouter(base) || !isFreeModel(model) || model === FREE_ROUTER) return null;
  return { models: [model, FREE_ROUTER] };
}

/**
 * Another free model to call ourselves when OpenRouter still returned the
 * down provider. Empty for a bad key, a moderation block, or a model that
 * was never free.
 */
export function freeRetry(status: number, said: string, model: string, base: string | undefined): string | null {
  if (!isOpenRouter(base) || !isFreeModel(model) || model === FREE_ROUTER) return null;
  if (status === 401 || status === 402 || status === 403) return null;
  if (/not a valid model|invalid model|no such model/i.test(said)) return null;
  const down =
    status >= 500 ||
    status === 408 ||
    status === 409 ||
    status === 425 ||
    status === 429 ||
    /degraded|provider returned error|no endpoints|overloaded|unavailable|rate.?limit/i.test(said);
  return down ? FREE_ROUTER : null;
}

/** The provider named in "Nvidia: DEGRADED function cannot be invoked", lowercased. */
export function downProvider(said: string): string | null {
  const match = /([A-Za-z][\w .'-]{0,40}?):\s*DEGRADED function cannot be invoked/i.exec(said);
  const name = match?.[1]?.trim().toLowerCase();
  return name && name !== "endpoint" ? name : null;
}
