import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { botChatSaveInput, botIdInput, botMainInput, botProfileInput } from "@/lib/security/inputs";

/** A team needs an account: a sign-in-off visitor has nowhere to keep one. */
async function refusal(userId: string): Promise<string | null> {
  const { isVisitorUserId } = await import("@/lib/auth/visitor");
  return isVisitorUserId(userId) ? "Sign in to keep a team of bots." : null;
}

export const listBots = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    if (await refusal(context.userId)) return [];
    const { listBotsFor } = await import("./team.server");
    return listBotsFor(context.userId);
  });

export const saveBot = createServerFn({ method: "POST" })
  .validator(botProfileInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const refused = await refusal(context.userId);
    if (refused) return { ok: false as const, error: refused };
    const { overLimit } = await import("@/lib/security/rate-limit");
    const busy = await overLimit("bot", context.userId);
    if (busy) return { ok: false as const, error: busy };
    const { saveBotFor } = await import("./team.server");
    return saveBotFor(context.userId, data);
  });

/** Stars a bot as the main one (an empty id: none), and returns the team. */
export const setMainBot = createServerFn({ method: "POST" })
  .validator(botMainInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    if (await refusal(context.userId)) return [];
    const { overLimit } = await import("@/lib/security/rate-limit");
    if (await overLimit("bot", context.userId)) return null;
    const { setMainFor } = await import("./team.server");
    return setMainFor(context.userId, data.id);
  });

export const deleteBot = createServerFn({ method: "POST" })
  .validator(botIdInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    if (await refusal(context.userId)) return [];
    const { deleteBotFor } = await import("./team.server");
    return deleteBotFor(context.userId, data.id);
  });

/** A bot's conversation, as the account keeps it. */
export const loadBotChat = createServerFn({ method: "POST" })
  .validator(botIdInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    // Not ok: the page keeps this browser's copy and uploads nothing, so a
    // refusal is never mistaken for an account with no conversation.
    if (await refusal(context.userId)) return { ok: false as const };
    const { overLimit } = await import("@/lib/security/rate-limit");
    if (await overLimit("bot", context.userId)) return { ok: false as const };
    const { chatFor } = await import("./team.server");
    return { ok: true as const, ...(await chatFor(context.userId, data.id)) };
  });

/** Keeps a bot's conversation on the account, so every device shows the same. */
export const saveBotChat = createServerFn({ method: "POST" })
  .validator(botChatSaveInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const refused = await refusal(context.userId);
    if (refused) return { ok: false as const, error: refused };
    const { overLimit } = await import("@/lib/security/rate-limit");
    const busy = await overLimit("save", context.userId);
    if (busy) return { ok: false as const, error: busy };
    const { saveChatFor } = await import("./team.server");
    return saveChatFor(context.userId, data.id, data.entries);
  });
