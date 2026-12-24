import { createServerFn } from "@tanstack/react-start";
import { pullCardInput } from "@/lib/security/inputs";
import { parsePullLink, pullDiffstat, pullPageFacts, pullUrl, type PullLink } from "./pull-link";

export type PullCard = {
  owner: string;
  repo: string;
  number: number;
  url: string;
  title: string;
  author: string;
  state: "open" | "closed" | "merged" | null;
  additions: number | null;
  deletions: number | null;
};

const KEEP_MS = 10 * 60_000;
const KEEP_MAX = 200;
const kept = new Map<string, { at: number; card: PullCard | null }>();

async function readPage(link: PullLink): Promise<string | null> {
  try {
    const res = await fetch(pullUrl(link), {
      headers: { "User-Agent": "aperture-pull-card" },
      signal: AbortSignal.timeout(8_000),
      redirect: "follow",
    });
    if (!res.ok) return null;
    const text = await res.text();
    return text.length > 1_500_000 ? text.slice(0, 1_500_000) : text;
  } catch {
    return null;
  }
}

/** Title, status, author and the line counts, from the public page. Null when GitHub has no such pull request. */
export async function readPullCard(link: PullLink): Promise<PullCard | null> {
  const key = `${link.owner}/${link.repo}#${link.number}`.toLowerCase();
  const now = Date.now();
  const hit = kept.get(key);
  if (hit && now - hit.at < KEEP_MS) return hit.card;
  const page = await readPage(link);
  const facts = page ? pullPageFacts(page, link.number) : null;
  const lines = page && facts ? pullDiffstat(page) : null;
  const card: PullCard | null = facts
    ? {
        owner: facts.owner,
        repo: facts.repo,
        number: link.number,
        url: pullUrl({ owner: facts.owner, repo: facts.repo, number: link.number }),
        title: facts.title,
        author: facts.author,
        state: facts.state,
        additions: lines?.additions ?? null,
        deletions: lines?.deletions ?? null,
      }
    : null;
  if (kept.size >= KEEP_MAX) kept.delete(kept.keys().next().value!);
  kept.set(key, { at: now, card });
  return card;
}

export const pullCardFacts = createServerFn({ method: "POST" })
  .validator(pullCardInput)
  .handler(async ({ data }): Promise<PullCard | null> => {
    const link = parsePullLink(data.url);
    if (!link) return null;
    return readPullCard(link);
  });
