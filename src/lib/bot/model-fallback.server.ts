import type { ResolvedModel } from "@/lib/billing/api";
import { PROVIDERS, type ProviderId } from "@/lib/billing/plans";
import { nextProvider } from "./model-fallback";

type Ready = Extract<ResolvedModel, { ok: true }>;

/** A key the person already saved, other than the one that could not answer. */
export async function fallbackResolved(
  userId: string,
  current: Ready,
  images: boolean,
): Promise<Ready | null> {
  if (current.provider === "replay") return null;
  const { resolveModel } = await import("@/lib/billing/api");
  const have = new Set<ProviderId>();
  for (const provider of PROVIDERS) {
    if (provider.id === current.provider || provider.id === current.source) continue;
    const next = await resolveModel(userId, provider.id, { replay: false });
    if (next.ok && next.provider === provider.id) have.add(provider.id);
  }
  const id = nextProvider(current.provider === "custom" ? "custom" : current.source, have, images);
  if (!id) return null;
  const next = await resolveModel(userId, id, { replay: false });
  return next.ok && next.provider === id ? next : null;
}
