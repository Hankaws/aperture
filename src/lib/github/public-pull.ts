/**
 * Check anyone's public pull request from its link (`public-pull.server.ts`
 * reads it, `public-check.ts` judges it). Open to signed-out visitors: it
 * reads only what GitHub serves to everyone and stores nothing per person.
 * A signed-in person's GitHub token, or the deployment's read token, is used
 * only when the diff has to come from GitHub's API.
 */
import { createServerFn } from "@tanstack/react-start";
import { publicCallerMiddleware } from "@/lib/auth/middleware";
import { overLimit } from "@/lib/security/rate-limit";
import { publicPullInput } from "@/lib/security/inputs";
import { parsePullLink, pullLinkFromPath, type PullLink } from "./pull-link";
import { limitedResult, type Reader } from "./read-limit";
import { isSampleCheckPull, sampleCheckResult } from "./public-check-sample";
import type { PublicCheckResult } from "./public-pull.server";
import { countCheck, outcomeEvents } from "@/lib/check-funnel";

export type { PublicCheckResult, PublicPull } from "./public-pull.server";

const reader = () => import("./public-pull.server");

export const checkPublicPull = createServerFn({ method: "POST" })
  .validator(publicPullInput)
  .middleware([publicCallerMiddleware])
  .handler(async ({ data, context }): Promise<PublicCheckResult> => {
    const link = parsePullLink(data.pr) ?? pullLinkFromPath(data.pr);
    if (!link) {
      await countCheck(["check_failed_bad_link"]);
      return {
        ok: false,
        error:
          "That is not a pull request link. Paste one like https://github.com/owner/repo/pull/12.",
      };
    }
    // The test site's recorded sample (`public-check-sample.ts`), for the accessibility audit.
    if (isSampleCheckPull(link)) {
      const { EmailPassword } = await import("@/lib/auth/email-password");
      if (EmailPassword.testAccounts(process.env).length > 0) {
        const result = sampleCheckResult();
        // As a real result has: each file opens its change on the pull request's Files tab.
        const { pullFileLink } = await import("./diff-link");
        const pull = { repo: `${link.owner}/${link.repo}`, number: link.number };
        const map = result.map?.map((folder) => ({
          ...folder,
          files: folder.files.map((file) => ({
            ...file,
            link: pullFileLink(pull, file.path, file.line),
          })),
        }));
        return { ...result, map };
      }
    }
    const { foundOr } = await reader();
    // Only a check that reads GitHub is counted.
    // The /check funnel (check-funnel.ts): counted on the server, as numbers per day only.
    await countCheck(["check_submitted"]);
    const started = Date.now();
    let result: PublicCheckResult;
    try {
      // Counted here, so a result kept from an earlier check (foundOr) counts as one that came back.
      result = await foundOr(link, () => checkFor(context.userId, link));
    } catch (error) {
      // checkFor answers its own failures; this is one from outside it.
      await countCheck(outcomeEvents({ ok: false, error: "" }, Date.now() - started, "error"));
      throw error;
    }
    await countCheck(outcomeEvents(result, Date.now() - started));
    return result;
  });

async function checkFor(userId: string | null, link: PullLink): Promise<PublicCheckResult> {
  const { callerLimitId, readAndCheck } = await reader();
  const busy = userId
    ? await overLimit("publicCheck", userId)
    : ((await overLimit("publicCheckAddress", callerLimitId())) ??
      (await overLimit("publicCheckAll", "everyone")));
  if (busy) return { ok: false, error: busy };
  let token: string | null = null;
  if (userId) {
    try {
      const { accountToken } = await import("./bot-github.server");
      token = await accountToken(userId);
    } catch {
      token = null;
    }
  }
  const whose: Reader = token
    ? "account"
    : process.env.APERTURE_GITHUB_READ_TOKEN?.trim()
      ? "site"
      : "none";
  token ??= process.env.APERTURE_GITHUB_READ_TOKEN?.trim() || null;
  try {
    const result = await readAndCheck(link, token);
    return !result.ok && result.limited ? limitedResult(whose) : result;
  } catch (error) {
    console.error("[public-check]", error);
    return {
      ok: false,
      error: "Could not read that pull request from GitHub. Try again in a moment.",
    };
  }
}
