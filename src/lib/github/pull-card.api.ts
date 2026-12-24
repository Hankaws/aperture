import { createServerFn } from "@tanstack/react-start";
import { pullCardInput } from "@/lib/security/inputs";
import { parsePullLink, type PullCard } from "./pull-link";

export type { PullCard };

export const pullCardFacts = createServerFn({ method: "POST" })
  .validator(pullCardInput)
  .handler(async ({ data }): Promise<PullCard | null> => {
    const link = parsePullLink(data.url);
    if (!link) return null;
    const { readPullCard } = await import("./pull-card.server");
    return readPullCard(link);
  });
