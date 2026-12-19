/**
 * Other open pull requests, for maintainer mode's possible-duplicate review.
 * Uses GitHub's API when a token is given, so the files each one changes are
 * in view. Without a token, the public pulls page is read instead: titles
 * and numbers only, because a server with no token runs out of API calls
 * quickly. Pure in the page parser; the listing function fetches through
 * an injected `get`, so tests never need the network.
 */
import { NEIGHBOR_LIMIT, type NeighborPull } from "../workspace/maintainer-checks.ts";

const API_VERSION = "2022-11-28";
const AGENT = "aperture-agent-check";
const FILES_PER_PULL = 100;

export type OpenPullsGet = (
  url: string,
  headers?: Record<string, string>,
) => Promise<{ status: number; text: string } | null>;

export type OpenPullsResult = { pulls: NeighborPull[]; source: "api" | "page" } | { error: string };

function headers(token?: string): Record<string, string> {
  return {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
    "User-Agent": AGENT,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function apiRoot(api: string | undefined): string {
  return (api ?? "https://api.github.com").replace(/\/$/, "");
}

/**
 * Open pull requests listed on GitHub's public pulls page: number and title.
 * Conservative: an unrecognised page returns none rather than guessing.
 */
export function parseOpenPullsPage(html: string, owner: string, repo: string): NeighborPull[] {
  const out: NeighborPull[] = [];
  const seen = new Set<number>();
  const take = (number: number, title: string) => {
    if (!Number.isSafeInteger(number) || number < 1 || seen.has(number)) return;
    const trimmed = title.replace(/\s+/g, " ").trim();
    if (!trimmed) return;
    seen.add(number);
    out.push({ number, title: trimmed.slice(0, 300), files: [] });
  };
  const escaped = `${owner}/${repo}`.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const href = new RegExp(
    `href="(?:https://github\\.com)?/${escaped}/pull/(\\d+)(?:/[\\w.-]*)?"[^>]*>\\s*([^<]+)\\s*</a>`,
    "gi",
  );
  for (const match of html.matchAll(href)) take(Number(match[1]), decode(match[2] ?? ""));
  // The page's embedded payload names each pull request even when the markup changes.
  const json = new RegExp(
    `"number":(\\d+),\\s*"title":"((?:\\\\.|[^"\\\\])*)"[^{}]{0,200}?"url":"https://github\\.com/${escaped}/pull/\\d+"`,
    "g",
  );
  const jsonAlt = new RegExp(
    `"url":"https://github\\.com/${escaped}/pull/(\\d+)"[^{}]{0,200}?"title":"((?:\\\\.|[^"\\\\])*)"`,
    "g",
  );
  for (const match of html.matchAll(json)) take(Number(match[1]), jsonString(match[2] ?? ""));
  for (const match of html.matchAll(jsonAlt)) take(Number(match[1]), jsonString(match[2] ?? ""));
  return out.slice(0, NEIGHBOR_LIMIT);
}

function decode(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function jsonString(text: string): string {
  try {
    return JSON.parse(`"${text}"`) as string;
  } catch {
    return text.replace(/\\"/g, '"').replace(/\\n/g, " ");
  }
}

type PullJson = { number?: number; title?: string; body?: string | null };
type FileJson = { filename?: string; previous_filename?: string };

async function readJson(
  get: OpenPullsGet,
  url: string,
  token?: string,
): Promise<{ status: number; data: unknown } | null> {
  const res = await get(url, headers(token));
  if (!res) return null;
  try {
    return { status: res.status, data: JSON.parse(res.text) };
  } catch {
    return { status: res.status, data: null };
  }
}

/**
 * Other open pull requests in `owner/repo`, excluding `except`. With a token
 * the files each one changes are included; without one, only titles, from the
 * public page.
 */
export async function listOpenPulls(input: {
  repo: string;
  except: number;
  token?: string;
  api?: string;
  pageUrl?: string;
  get: OpenPullsGet;
}): Promise<OpenPullsResult> {
  const [owner, repo] = input.repo.split("/");
  if (!owner || !repo) return { error: "The repository name is missing." };

  if (input.token) {
    const listed = await readJson(
      input.get,
      `${apiRoot(input.api)}/repos/${owner}/${repo}/pulls?state=open&per_page=${NEIGHBOR_LIMIT}&sort=updated`,
      input.token,
    );
    if (!listed) return { error: "GitHub did not respond when listing open pull requests." };
    if (listed.status === 401 || listed.status === 403)
      return { error: "The token could not list open pull requests." };
    if (listed.status !== 200 || !Array.isArray(listed.data))
      return { error: "GitHub did not return the open pull requests." };
    const candidates = (listed.data as PullJson[])
      .filter((row) => typeof row.number === "number" && row.number !== input.except)
      .slice(0, NEIGHBOR_LIMIT);
    const pulls: NeighborPull[] = [];
    for (const row of candidates) {
      const files = await readJson(
        input.get,
        `${apiRoot(input.api)}/repos/${owner}/${repo}/pulls/${row.number}/files?per_page=${FILES_PER_PULL}`,
        input.token,
      );
      const names: string[] = [];
      if (files?.status === 200 && Array.isArray(files.data)) {
        for (const file of files.data as FileJson[]) {
          if (typeof file.filename === "string") names.push(file.filename);
          if (typeof file.previous_filename === "string") names.push(file.previous_filename);
        }
      }
      pulls.push({
        number: row.number!,
        title: typeof row.title === "string" ? row.title : `#${row.number}`,
        body: typeof row.body === "string" ? row.body : "",
        files: names,
      });
    }
    return { pulls, source: "api" };
  }

  const page = input.pageUrl ?? `https://github.com/${owner}/${repo}/pulls`;
  const res = await input.get(page, { "User-Agent": AGENT });
  if (!res || res.status !== 200)
    return {
      error: "The repository's open pull requests could not be listed from the public page.",
    };
  const pulls = parseOpenPullsPage(res.text, owner, repo).filter(
    (row) => row.number !== input.except,
  );
  return { pulls, source: "page" };
}

/** `fetch` as an `OpenPullsGet`, with a short timeout and no throw. */
export async function fetchOpenPulls(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; text: string } | null> {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    // Cap a runaway page; the listing never needs more than this.
    return { status: res.status, text: text.slice(0, 2_000_000) };
  } catch {
    return null;
  }
}
