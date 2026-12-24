import type { ResolvedModel } from "@/lib/billing/api";
import { PROVIDERS, type ModelSource, type ProviderId } from "@/lib/billing/plans";
import { anotherMayHelp, fallbackNote, modelLabel, nextProvider } from "./model-fallback";

type Ready = Extract<ResolvedModel, { ok: true }>;
/** A recording cannot answer a chat, so the model is always a real one. */
type Answers = Exclude<Ready["provider"], "replay">;

/** Who answers a chat: the model the person chose, unless they pressed for another one. */
export type ChatModel = {
  ok: true;
  resolved: Ready & { provider: Answers };
  /** The provider they chose, or null when it can no longer be asked. */
  chosen: Ready["provider"] | null;
  /** Said before an answer that is not from the chosen model. */
  note: string | null;
};

/**
 * The model that answers: the one the person chose (`source`; null, the account's). Or
 * `provider`, for this answer only, because they pressed for it when theirs could not answer.
 */
export async function chatModel(
  userId: string,
  source: ModelSource | null,
  provider?: ProviderId,
): Promise<ChatModel | { ok: false; error: string }> {
  const { resolveModel } = await import("@/lib/billing/api");
  const own = await resolveModel(userId, source, { replay: false });
  const resolved = provider ? await resolveModel(userId, provider, { replay: false }) : own;
  if (!resolved.ok) return { ok: false, error: resolved.error };
  const answers = resolved.provider;
  if (answers === "replay")
    return { ok: false, error: "Add your own model key in Settings to talk to the bot." };
  const chosen = own.ok ? own.provider : null;
  const note =
    answers === chosen ? null : fallbackNote(own.ok ? modelLabel(own) : null, modelLabel(resolved));
  return { ok: true, resolved: { ...resolved, provider: answers }, chosen, note };
}

/**
 * Another model the person saved a key for, to offer after `error`, or null. Only offered:
 * it gets nothing before they press for it.
 */
export async function otherModel(
  userId: string,
  error: unknown,
  { chosen, resolved }: ChatModel,
  images: boolean,
): Promise<ProviderId | null> {
  if (!anotherMayHelp(error)) return null;
  const { resolveModel } = await import("@/lib/billing/api");
  const have = new Set<ProviderId>();
  for (const { id } of PROVIDERS) {
    const saved = await resolveModel(userId, id, { replay: false });
    if (saved.ok && saved.provider === id) have.add(id);
  }
  return nextProvider(chosen, have, images, resolved.provider);
}
