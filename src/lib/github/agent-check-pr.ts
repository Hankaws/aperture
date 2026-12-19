/**
 * Open the pull request that adds Agent Check. The check page asks; this
 * writes one workflow file on a branch and opens the pull request. A token
 * that cannot push the repository does not write anything.
 */
import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { overLimit } from "@/lib/security/rate-limit";
import { openAgentCheckInput } from "@/lib/security/inputs";
import {
  AGENT_CHECK_WORKFLOW_PATH,
  branchNameOk,
  checkOffer,
  workflowToCommit,
} from "./agent-check-workflow";

export const AGENT_CHECK_BRANCH = "aperture/agent-check";

export type OpenAgentCheckResult =
  | { ok: true; url: string; pull?: number; already?: boolean }
  | { ok: false; kind: "connect" | "send"; error: string };

const HEAD = AGENT_CHECK_BRANCH;

export const openAgentCheck = createServerFn({ method: "POST" })
  .validator(openAgentCheckInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<OpenAgentCheckResult> => {
    const busy = await overLimit("publish", context.userId);
    if (busy) return { ok: false, kind: "send", error: busy };
    if (!branchNameOk(data.branch))
      return { ok: false, kind: "send", error: "That repository has no branch to open this on." };
    const owner = data.owner;
    const repo = data.repo;
    if (owner.includes("/") || repo.includes("/"))
      return { ok: false, kind: "send", error: "That repository name is not valid." };
    const { accountToken, githubJson } = await import("./bot-github.server");
    const token = await accountToken(context.userId);
    if (!token)
      return {
        ok: false,
        kind: "connect",
        error: "Connect GitHub first. That is the permission this needs.",
      };
    const root = `https://api.github.com/repos/${owner}/${repo}`;
    try {
      const info = await githubJson(root, token);
      const push = Boolean((info.body as { permissions?: { push?: boolean } }).permissions?.push);
      const offer = checkOffer(info.status, info.status === 200 ? push : undefined);
      if (offer === "connect")
        return {
          ok: false,
          kind: "connect",
          error: "GitHub rejected that token. Connect it again.",
        };
      if (offer === "send")
        return { ok: false, kind: "send", error: "This token cannot change that repository." };

      const path = AGENT_CHECK_WORKFLOW_PATH.split("/").map(encodeURIComponent).join("/");
      const present = await githubJson(
        `${root}/contents/${path}?ref=${encodeURIComponent(data.branch)}`,
        token,
      );
      if (present.status === 200) {
        const url = String((present.body as { html_url?: string }).html_url ?? "");
        if (url) return { ok: true, url, already: true };
      }

      const ref = await githubJson(
        `${root}/git/ref/heads/${data.branch.split("/").map(encodeURIComponent).join("/")}`,
        token,
      );
      const base = String((ref.body as { object?: { sha?: string } }).object?.sha ?? "");
      if (ref.status !== 200 || !/^[0-9a-f]{40}$/i.test(base)) {
        return { ok: false, kind: "send", error: "Could not read that repository's branch." };
      }
      const parent = await githubJson(`${root}/git/commits/${base}`, token);
      const baseTree = String((parent.body as { tree?: { sha?: string } }).tree?.sha ?? "");
      if (!baseTree)
        return { ok: false, kind: "send", error: "Could not read that repository's branch." };

      const file = workflowToCommit(data.install);
      const blob = await githubJson(`${root}/git/blobs`, token, {
        method: "POST",
        body: JSON.stringify({ content: file, encoding: "utf-8" }),
      });
      const blobSha = String((blob.body as { sha?: string }).sha ?? "");
      if (blob.status !== 201 || !blobSha)
        return { ok: false, kind: "send", error: "GitHub did not take the check." };

      const tree = await githubJson(`${root}/git/trees`, token, {
        method: "POST",
        body: JSON.stringify({
          base_tree: baseTree,
          tree: [{ path: AGENT_CHECK_WORKFLOW_PATH, mode: "100644", type: "blob", sha: blobSha }],
        }),
      });
      const treeSha = String((tree.body as { sha?: string }).sha ?? "");
      if (tree.status !== 201 || !treeSha)
        return { ok: false, kind: "send", error: "GitHub did not take the check." };

      const commit = await githubJson(`${root}/git/commits`, token, {
        method: "POST",
        body: JSON.stringify({
          message: "Check every pull request with Aperture",
          tree: treeSha,
          parents: [base],
        }),
      });
      const sha = String((commit.body as { sha?: string }).sha ?? "");
      if (commit.status !== 201 || !sha)
        return { ok: false, kind: "send", error: "GitHub did not take the check." };

      const created = await githubJson(`${root}/git/refs`, token, {
        method: "POST",
        body: JSON.stringify({ ref: `refs/heads/${HEAD}`, sha }),
      });
      if (created.status !== 201 && created.status !== 422) {
        return { ok: false, kind: "send", error: "Could not open the branch." };
      }

      const pr = await githubJson(`${root}/pulls`, token, {
        method: "POST",
        body: JSON.stringify({
          title: "Check every pull request with Aperture",
          head: HEAD,
          base: data.branch,
          body: "Adds Aperture Agent Check, so each pull request gets one comment saying what failed and what could not be checked.\n\nOpened from Aperture.",
        }),
      });
      if (pr.status === 201) {
        const url = String((pr.body as { html_url?: string }).html_url ?? "");
        const number = Number((pr.body as { number?: number }).number ?? 0);
        if (url) return { ok: true, url, pull: number || undefined };
      }
      if (pr.status === 422) {
        const open = await githubJson(
          `${root}/pulls?head=${encodeURIComponent(`${owner}:${HEAD}`)}&state=open`,
          token,
        );
        const first = Array.isArray(open.body)
          ? (open.body[0] as { html_url?: string; number?: number })
          : null;
        if (first?.html_url) return { ok: true, url: first.html_url, pull: first.number };
      }
      return {
        ok: false,
        kind: "send",
        error: "The branch is there, but the pull request was not opened.",
      };
    } catch (error) {
      return {
        ok: false,
        kind: "send",
        error: error instanceof Error ? error.message : "Could not reach GitHub.",
      };
    }
  });
