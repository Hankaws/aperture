import { createServerFn } from "@tanstack/react-start";
import { publicCallerMiddleware } from "@/lib/auth/middleware";
import { pullCardInput } from "@/lib/security/inputs";
import { parsePullLink, type PullCard } from "./pull-link";

export type { PullCard };

export const pullCardFacts = createServerFn({ method: "POST" })
  .validator(pullCardInput)
  .middleware([publicCallerMiddleware])
  .handler(async ({ context, data }): Promise<PullCard | null> => {
    const link = parsePullLink(data.url);
    if (!link) return null;
    const { overLimit } = await import("@/lib/security/rate-limit");
    const { callerAddress } = await import("./public-pull.server");
    // Past the limit it is a plain link, as for a page that cannot be read.
    if (await overLimit("pullCards", context.userId ?? `ip:${callerAddress()}`)) return null;
    const { readPullCard } = await import("./pull-card.server");
    return readPullCard(link);
  });
