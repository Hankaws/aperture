/** Open the pull request that adds Agent Check, with the signed-in user's token. */
import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { overLimit } from "@/lib/security/rate-limit";
import { openAgentCheckInput } from "@/lib/security/inputs";
import type { OpenAgentCheckResult } from "./agent-check-install.server";

export type { OpenAgentCheckResult } from "./agent-check-install.server";

export const openAgentCheck = createServerFn({ method: "POST" })
  .validator(openAgentCheckInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<OpenAgentCheckResult> => {
    const busy = await overLimit("publish", context.userId);
    if (busy) return { ok: false, kind: "send", error: busy };
    const { accountToken, githubJson } = await import("./bot-github.server");
    const token = await accountToken(context.userId);
    if (!token)
      return {
        ok: false,
        kind: "connect",
        error: "Connect GitHub first. That is the permission this needs.",
      };
    const { installAgentCheck } = await import("./agent-check-install.server");
    return installAgentCheck(data, (url, init) => githubJson(url, token, init));
  });
