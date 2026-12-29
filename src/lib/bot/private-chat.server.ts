import { overLimit } from "@/lib/security/rate-limit";
import type { ChatTurn } from "./chat";
import { replyMemories, type Memory } from "./memory";
import { noteFirst } from "./model-fallback";
import { cleanBotName } from "./my-bot";
import { privateChatId, privateMessages, privateReply } from "./private-chat";
import { failureLine } from "@/lib/billing/link-check";
import type { ProviderId } from "@/lib/billing/plans";

export type PrivateChatReply =
  | {
      ok: true;
      reply: string;
      /** Lines the reply offers to remember, waiting for the person's yes. */
      memories: Memory[];
      /** A slow answer, or a certificate about to expire. Not part of the reply. */
      aside?: string;
    }
  /** `other`: another model they saved a key for, to offer. It has been sent nothing. */
  | { ok: false; error: string; other?: ProviderId };

/** A sign-in-off visitor has no account to keep it on: their browser keeps it. */
export async function isVisitor(userId: string): Promise<boolean> {
  const { isVisitorUserId } = await import("@/lib/auth/visitor");
  return isVisitorUserId(userId);
}

/**
 * One turn of the private chat: the person's model answers, with no tools
 * and no repository. Spends their key, or the hosted plan, as the bots do.
 * With `onText`, the answer arrives as it is written (`/api/private-chat`);
 * without, all at once (the `privateChat` server function). Stopped through
 * `signal`, it still counts as a run: the model worked until then.
 */
export async function runPrivateChat(
  userId: string,
  turns: ChatTurn[],
  {
    onText,
    signal,
    botName,
    images: rawImages,
    files: rawFiles,
    editor: rawEditor,
    provider,
    privacyMode,
  }: {
    onText?: (delta: string) => void;
    signal?: AbortSignal;
    /** What the person named their bot; cleaned here, as anything sent is. */
    botName?: string;
    /** Pictures and text files attached to the newest message, as sent: checked here. */
    images?: unknown;
    files?: unknown;
    /** Summoned in the editor: what it shows (`editor-context.ts`), as sent: checked here. */
    editor?: unknown;
    /** Another saved model than the chosen one, for this answer: the person pressed for it. */
    provider?: ProviderId;
    /** `enterprise_spec_only` asks for Enterprise spec-only mode (`privacy-mode.ts`). */
    privacyMode?: unknown;
  } = {},
): Promise<PrivateChatReply> {
  const busy = await overLimit("botChat", userId);
  if (busy) return { ok: false, error: busy };
  const { validImages } = await import("@/lib/agent/images");
  const { validFiles } = await import("./attachments");
  const images = validImages(rawImages);
  if ("error" in images) return { ok: false, error: images.error };
  const files = validFiles(rawFiles);
  if ("error" in files) return { ok: false, error: files.error };
  const { validEditorContext } = await import("./editor-context");
  const editor = rawEditor == null ? null : validEditorContext(rawEditor);
  // Enterprise spec-only mode: attached files and the open file are company text to withhold.
  const { PrivacyScope } = await import("@/lib/security/privacy-mode.server");
  const company = files.files.map((file) => file.text);
  if (editor?.text) company.push(editor.text);
  PrivacyScope.enter({ mode: PrivacyScope.modeFor(privacyMode), company });
  if (rawEditor != null && !editor) return { ok: false, error: "Invalid request" };
  const { recordAgentRun } = await import("@/lib/billing/api");
  const { chatModel, otherModel } = await import("./model-fallback.server");
  const model = await chatModel(userId, null, provider);
  if (!model.ok) return model;
  const { resolved, note } = model;
  const { complete, completeStreaming } = await import("@/lib/agent/complete.server");
  const cfg = {
    provider: resolved.provider,
    apiKey: resolved.apiKey,
    base: resolved.base,
    model: resolved.model,
  };
  // What it remembers about them: none for a visitor, who has no account to keep it on.
  const visitor = await isVisitor(userId);
  const store = await import("./memory-store");
  const botId = privateChatId(userId);
  const q = visitor
    ? null
    : await (await import("./memory.server")).memoryQuery().catch(() => null);
  const known = q ? await store.listMemories(q, userId, botId).catch(() => null) : null;
  const today = new Date().toISOString().slice(0, 10);
  const { asideFrom, watchCert } = await import("@/lib/security/cert-left.server");
  const { openaiCompatBase } = await import("@/lib/agent/complete.server");
  const base =
    resolved.base || (resolved.provider === "custom" ? "" : openaiCompatBase(resolved.provider));
  const cert = watchCert(base || undefined);
  const started = Date.now();
  const messages = privateMessages(
    turns,
    today,
    known,
    cleanBotName(botName),
    {
      images: images.images,
      files: files.files,
    },
    editor,
  );
  if (signal?.aborted) return { ok: false, error: "Stopped." };
  try {
    const out = onText
      ? await completeStreaming(cfg, messages, false, noteFirst(note, onText, signal), signal, [])
      : await complete(cfg, messages, false, signal, []);
    await recordAgentRun(userId, resolved.hosted, resolved.cents);
    if (signal?.aborted) return { ok: false, error: "Stopped." };
    const { text, proposed } = replyMemories(privateReply(out.content));
    const memories =
      q && known && proposed.length
        ? await store.proposeMemories(q, userId, botId, proposed).catch(() => [])
        : [];
    const aside = await asideFrom(Date.now() - started, cert);
    const reply = note ? `${note}\n\n${privateReply(text)}` : privateReply(text);
    return { ok: true, reply, memories, ...(aside ? { aside } : {}) };
  } catch (error) {
    const failed = { ok: false as const, error: failureLine(error, "The model could not answer.") };
    if (signal?.aborted) {
      // Stopped partway: the model worked until then, so it counts as a run.
      await recordAgentRun(userId, resolved.hosted, resolved.cents).catch(() => {});
      return failed;
    }
    const pictures = images.images.length > 0;
    const other = await otherModel(userId, error, model, pictures).catch(() => null);
    return { ...failed, ...(other ? { other } : {}) };
  }
}
