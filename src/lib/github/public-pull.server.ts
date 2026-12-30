import { createHmac, randomBytes } from "node:crypto";
/**
 * Reads a public pull request for the check page (`public-check.ts` judges
 * it), with nothing from GitHub's API when it can: the pull request's page
 * for its title and state, its `.diff`, and files from
 * raw.githubusercontent.com at `refs/pull/N/head`. A server with no token
 * gets 60 API calls an hour, shared with whoever else is on its address,
 * so the API is only a fallback for the diff. Server-only.
 *
 * A result is kept for ten minutes per pull request, so a shared link
 * opened many times reads GitHub once.
 *
 * Judging a pull request takes the server's time, so each gets a few seconds
 * (`workOn`), and all of them together a part of every minute.
 */
import { getRequest } from "@tanstack/react-start/server";
import { hashKey } from "../security/secrets.server.ts";
import type { CheckRow } from "@/lib/workspace/checks";
import { agentOf } from "../bot/scorecard.ts";
import { isRecord } from "../guards.ts";
import { stretch, within } from "../security/time-limit.ts";
import { visitorAddress } from "../security/visitor-address.ts";
import { addedDependencies, lookupPackages, skipReason } from "../workspace/package-registry.ts";
import { applyLookupsToSafety, replaceSafetyRow } from "../workspace/package-safety.ts";
import { safetyFindings } from "../workspace/safety.ts";
import { installOf, LOCKFILES, type Install } from "./agent-check-workflow.ts";
import { checksFromGithub } from "./ci.ts";
import { verdictOf, type Verdict } from "./check-summary.ts";
import { fetchOpenPulls, listOpenPulls } from "./open-pulls.ts";
import { claimsVsCi, headShaFromPage, prCiLine, prCiUnread, type PrCi } from "./pr-ci.ts";
import {
  assemble,
  firstReads,
  importProbes,
  publicChange,
  PUBLIC_LIMITS,
  publicRows,
} from "./public-check.ts";
import { parseDiff } from "./pull-diff.ts";
import { changeMap, type MappedFolder } from "./change-map.ts";
import { pullFileLink } from "./diff-link.ts";
import { pullPageFacts, type PullFacts, type PullLink } from "./pull-link.ts";
import { tsParseCheck } from "../workspace/ts-parse.ts";
import { serverTs } from "../workspace/typescript.server.ts";
import {
  parseMaintainerConfig,
  POLICY_PATHS,
  type NeighborPull,
} from "../workspace/maintainer-checks.ts";
import { CHECKS_PATH } from "../workspace/project-checks.ts";

const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";
const KEEP_MS = 10 * 60_000;
const KEEP_MAX = 200;
const CONCURRENCY = 12;
const DIFF_BYTES = 8_000_000;
const AGENT = "aperture-public-check";

export type PublicPull = {
  owner: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  /** The agent that wrote it, when one did. */
  agent: string | null;
  state: "open" | "closed" | "merged" | null;
  changedFiles: number;
};

/** What adding Agent Check to the repository takes: how it installs, and the branch to commit to. */
export type PublicSetup = { install: Install; branch: string | null };

export type PublicCheckResult =
  | {
      ok: true;
      pull: PublicPull;
      setup: PublicSetup;
      rows: CheckRow[];
      verdict: Verdict;
      notChecked: string[];
      /** What the result cannot see, in a sentence each. */
      notes: string[];
      /** How the pull request's own CI went, and that Aperture did not run it. */
      ci: string;
      checkedAt: string;
      /** Its files by folder, each marked by the checks that named it (`changeMap`). */
      map?: MappedFolder[];
    }
  | {
      ok: false;
      error: string;
      /** GitHub's hourly limit stopped the read (`limitedResult` words it). */
      limited?: true;
      /** Connecting a GitHub account would give the check its own limit. */
      connect?: true;
    };

/** The caller's address, for a signed-out visitor's rate limit. */
function callerAddress(): string {
  try {
    const request = getRequest();
    return (request && visitorAddress(request.headers)?.address) || "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * The rate-limit id of a signed-out visitor. The shared count is kept in the database
 * (`rate_limit_counts`), so the address itself is not written there: only a keyed hash of it,
 * which still counts each address apart. The key is this server's secrets key, so the hash cannot
 * be reversed by trying every address. Without one, a key made once per server copy is used.
 */
export function callerLimitId(): string {
  return addressLimitId(callerAddress(), limitKey());
}

/** `ip:` and 32 hex characters of an HMAC of the address. Pure, for tests. */
export function addressLimitId(address: string, key: Buffer): string {
  return `ip:${createHmac("sha256", key).update(address).digest("hex").slice(0, 32)}`;
}

let copyKey: Buffer | undefined;

function limitKey(): Buffer {
  try {
    return hashKey();
  } catch {
    copyKey ??= randomBytes(32);
    return copyKey;
  }
}

export async function get(
  url: string,
  headers: Record<string, string> = {},
): Promise<Response | null> {
  try {
    return await fetch(url, {
      headers: { "User-Agent": AGENT, ...headers },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return null;
  }
}

/**
 * A body as text when it is no bigger than `max`, else null. It is read piece by piece up to there,
 * since a `content-length` is the length as sent, which is not that of the text when it came packed.
 */
export async function textOf(res: Response | null, max: number): Promise<string | null> {
  if (!res || res.status !== 200) return null;
  const pieces: Uint8Array[] = [];
  let size = Number(res.headers.get("content-length") ?? 0) > max ? Infinity : 0;
  const reader = res.body?.getReader();
  try {
    for (;;) {
      if (size > max) return null;
      const next = await reader?.read();
      if (!next?.value) break;
      size += next.value.byteLength;
      pieces.push(next.value);
    }
  } finally {
    await reader?.cancel();
  }
  const bytes = Buffer.concat(pieces);
  if (bytes.subarray(0, 8_000).includes(0)) return null;
  return new TextDecoder().decode(bytes);
}

/** What a request to GitHub's API says of itself; `accept` is the form of the answer. */
export function apiHeaders(token: string | null, accept = "application/vnd.github+json") {
  return {
    Accept: accept,
    "X-GitHub-Api-Version": "2022-11-28",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/** Whether GitHub's API refused because its hourly limit is used up. */
function isLimited(res: Response | null): boolean {
  return (
    (res?.status === 403 || res?.status === 429) && res.headers.get("x-ratelimit-remaining") === "0"
  );
}

export type DiffGot = { text: string } | { error: "missing" | "limited" | "large" | "failed" };

/**
 * Where a pull request is read from: what GitHub shows everyone, or its API as an account that
 * may see it (`hosted-check.server.ts`). The checks are the same.
 */
export type PullSource = {
  /** The diff, and what GitHub says of the pull request where it could be read. */
  pull(work: <T>(step: () => T) => T): Promise<{
    diff: DiffGot;
    facts: PullFacts | null;
    headSha: string | null;
  }>;
  /** A file at the pull request's head, or at the tip of `branch`. */
  file(link: PullLink, path: string, branch?: string): Promise<Response | null>;
  /** What to say when there is no such pull request to read. */
  missing: string;
  /** Leave the pull request's own CI unread: it has only just begun. */
  withoutCi?: true;
};

async function readDiff(link: PullLink, token: string | null): Promise<DiffGot> {
  const { owner, repo, number } = link;
  const plain = await get(`https://github.com/${owner}/${repo}/pull/${number}.diff`);
  if (plain?.status === 200) {
    const text = await textOf(plain, DIFF_BYTES);
    return text === null ? { error: "large" } : { text };
  }
  // The diff host refused or could not be reached: the API serves the same diff. A token may see
  // private repositories too, and this page is for public ones, so ask which this one is first.
  if (token) {
    const about = await get(`${API}/repos/${owner}/${repo}`, apiHeaders(token));
    if (isLimited(about)) return { error: "limited" };
    const repository = await jsonOf(about);
    if (!isRecord(repository))
      return { error: [about, plain].some((res) => res?.status === 404) ? "missing" : "failed" };
    if (repository.private !== false) return { error: "missing" };
  }
  const api = await get(
    `${API}/repos/${owner}/${repo}/pulls/${number}`,
    apiHeaders(token, "application/vnd.github.diff"),
  );
  if (!api) return { error: "failed" };
  if (api.status === 200) {
    const text = await textOf(api, DIFF_BYTES);
    return text === null ? { error: "large" } : { text };
  }
  if (isLimited(api)) return { error: "limited" };
  if (api.status === 404 || plain?.status === 404) return { error: "missing" };
  if (api.status === 406 || api.status === 422) return { error: "large" };
  return { error: "failed" };
}

/** What GitHub shows everyone; `token` is only for the diff, when the page does not serve it. */
function publicSource(asked: PullLink, token: string | null): PullSource {
  return {
    async pull(work) {
      const pageUrl = `https://github.com/${asked.owner}/${asked.repo}/pull/${asked.number}`;
      const readPage = () => get(pageUrl).then((res) => textOf(res, 5_000_000));
      const [first, diff] = await Promise.all([readPage(), readDiff(asked, token)]);
      // The page is only for the title, author and state: one more try when GitHub did not serve it.
      const page = first ?? (await readPage());
      const facts = page ? work(() => pullPageFacts(page, asked.number)) : null;
      return { diff, facts, headSha: facts?.headSha ?? work(() => headShaFromPage(page ?? "")) };
    },
    file(link, path, branch) {
      const file = path.split("/").map(encodeURIComponent).join("/");
      const ref = branch ? encodeURIComponent(branch) : `refs/pull/${link.number}/head`;
      return get(`${RAW}/${link.owner}/${link.repo}/${ref}/${file}`);
    },
    missing: `GitHub shows no public pull request #${asked.number} in ${asked.owner}/${asked.repo}. Private repositories cannot be checked here: add Agent Check to them instead.`,
  };
}

/** A script's text to judge it by; any other file only needs to be there (an image is imported, not read). */
const SCRIPT_PATH = /\.(?:[cm]?[jt]sx?|json)$/i;

/** What an import finds at `path`: the text, "" for a file that is there but not text (an image), or null. */
async function lookFor(from: PullSource, link: PullLink, path: string): Promise<string | null> {
  const res = await from.file(link, path);
  if (!res || res.status !== 200) return null;
  if (SCRIPT_PATH.test(path)) return textOf(res, PUBLIC_LIMITS.fileBytes);
  await res.body?.cancel();
  return "";
}

/** Whether a file is at the pull request's head, without reading it (a lockfile can be megabytes). */
async function isThere(from: PullSource, link: PullLink, path: string): Promise<boolean> {
  const res = await from.file(link, path);
  await res?.body?.cancel();
  return res?.status === 200;
}

/** Each path's text at the pull request's head; a path that is not there, or not text, is left out. */
async function readAll(
  from: PullSource,
  link: PullLink,
  paths: string[],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  let next = 0;
  async function worker() {
    while (next < paths.length) {
      const path = paths[next++]!;
      const text = await textOf(await from.file(link, path), PUBLIC_LIMITS.fileBytes);
      if (text !== null) out[path] = text;
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, paths.length) }, worker));
  return out;
}

/** The first of `candidates` that is there, in order: where resolution would find the import. */
async function firstThere(
  from: PullSource,
  link: PullLink,
  candidates: string[],
): Promise<[string, string] | null> {
  for (let i = 0; i < candidates.length; i += 4) {
    const batch = candidates.slice(i, i + 4);
    const texts = await Promise.all(batch.map((path) => lookFor(from, link, path)));
    const at = texts.findIndex((text) => text !== null);
    if (at !== -1) return [batch[at]!, texts[at]!];
  }
  return null;
}

async function jsonOf(res: Response | null): Promise<unknown> {
  if (!res || res.status !== 200) {
    await res?.body?.cancel();
    return null;
  }
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** The pull request's own check runs and commit statuses at the head, when GitHub will serve them. */
async function readPrCi(link: PullLink, sha: string | null, token: string | null): Promise<PrCi> {
  const ref = sha ?? `pull/${link.number}/head`;
  const headers = apiHeaders(token);
  const [runsRes, statusRes] = await Promise.all([
    get(`${API}/repos/${link.owner}/${link.repo}/commits/${ref}/check-runs?per_page=100`, headers),
    get(`${API}/repos/${link.owner}/${link.repo}/commits/${ref}/status`, headers),
  ]);
  if (isLimited(runsRes) && isLimited(statusRes)) return prCiUnread();
  const [runs, statuses] = await Promise.all([jsonOf(runsRes), jsonOf(statusRes)]);
  if (runs === null && statuses === null) return prCiUnread();
  const { checks } = checksFromGithub(runs, statuses);
  return prCiLine(checks);
}

/** How long the server may work on one pull request, waiting for GitHub not counted. */
const PULL_MS = 8_000;
/** How long it may work on all of them together in any minute. */
const MINUTE_MS = 20_000;

/** Work that was not done, or not to its end; the message is for the person. */
export class NotDone extends Error {}
class TooLong extends NotDone {}
/** Others have the server's time right now: the same check may do a moment later. */
export class Busy extends NotDone {}

let lately: Array<{ at: number; ms: number }> = [];

/** Does the steps of one pull request, each only as long as there is time left for it. */
export function workOn(pullMs = PULL_MS, minuteMs = MINUTE_MS): <T>(step: () => T) => T {
  let left = pullMs;
  return (step) => {
    const at = performance.now();
    lately = lately.filter((work) => at - work.at < 60_000);
    if (lately.reduce((ms, work) => ms + work.ms, 0) >= minuteMs)
      throw new Busy("Many pull requests are being checked here right now. Try again in a minute.");
    try {
      const done = within(stretch(left), step);
      if (done) return done.value;
      left = 0;
    } finally {
      const ms = performance.now() - at;
      left -= ms;
      lately.push({ at, ms });
    }
    throw new TooLong(
      "This pull request takes too long to check here. Agent Check reads any size in the repository's own CI.",
    );
  };
}

const kept = new Map<string, { at: number; result: PublicCheckResult }>();
const running = new Map<string, Promise<PublicCheckResult>>();
const keyOf = ({ owner, repo, number }: PullLink) => `${owner}/${repo}#${number}`.toLowerCase();

/**
 * What the check of this pull request found within ten minutes, or is finding right now for
 * whoever opened it first: a link that was passed on is opened by many. Otherwise what `run` finds.
 */
export async function foundOr(
  asked: PullLink,
  run: () => Promise<PublicCheckResult>,
): Promise<PublicCheckResult> {
  const key = keyOf(asked);
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.result;
  const first = running.get(key);
  if (first) {
    // It may have failed for a reason of theirs, such as a limit.
    const theirs = await first.catch(() => null);
    if (theirs?.ok) return theirs;
  }
  const mine = run();
  running.set(key, mine);
  try {
    return await mine;
  } finally {
    if (running.get(key) === mine) running.delete(key);
  }
}

/** Reads the pull request from GitHub and checks it. The result is kept for `foundOr`. */
export async function readAndCheck(
  asked: PullLink,
  token: string | null,
): Promise<PublicCheckResult> {
  const now = Date.now();
  const keep = (result: PublicCheckResult) => {
    if (kept.size >= KEEP_MAX) kept.delete(kept.keys().next().value!);
    kept.set(keyOf(asked), { at: now, result });
    return result;
  };
  try {
    const result = await checkFrom(publicSource(asked, token), asked, token, now);
    return result.ok ? keep(result) : result;
  } catch (error) {
    if (!(error instanceof NotDone)) throw error;
    const result = { ok: false as const, error: error.message };
    return error instanceof TooLong ? keep(result) : result;
  }
}

/** Checks a pull request read from `from`. Nothing is kept. Throws `NotDone` when it could not be finished. */
export async function checkFrom(
  from: PullSource,
  asked: PullLink,
  token: string | null,
  now: number,
  work = workOn(),
): Promise<PublicCheckResult> {
  const { diff: diffGot, facts, headSha: sha } = await from.pull(work);
  if ("error" in diffGot) {
    const error =
      diffGot.error === "missing"
        ? from.missing
        : diffGot.error === "large"
          ? "This pull request's diff is too big to read here. Agent Check reads any size in the repository's own CI."
          : "Could not read that pull request from GitHub. Try again in a moment.";
    // Whose limit it was is the caller's to say (`limitedResult`): it knows which token it gave.
    if (diffGot.error === "limited") return { ok: false, error, limited: true };
    return { ok: false, error };
  }
  const link: PullLink = facts
    ? { owner: facts.owner, repo: facts.repo, number: asked.number }
    : asked;

  const { diff, reads } = work(() => {
    const files = parseDiff(diffGot.text);
    return { diff: files, reads: firstReads(files) };
  });
  const read = await readAll(from, link, reads);
  const { assembled, files, edits, added, npmrc, toCheck, probes } = work(() => {
    const assembled = assemble(diff, read);
    const { files, edits } = publicChange(diff, assembled);
    const added = addedDependencies(files, edits);
    const npmrc = assembled.head[".npmrc"] ?? assembled.known[".npmrc"] ?? assembled.base[".npmrc"];
    const toCheck = added.filter((dep) => !skipReason(dep, npmrc)).map((dep) => dep.name);
    return { assembled, files, edits, added, npmrc, toCheck, probes: importProbes(assembled) };
  });
  const registryPromise = toCheck.length > 0 ? lookupPackages(toCheck) : Promise.resolve(new Map());
  const ciPromise = from.withoutCi ? null : readPrCi(link, sha, token);
  const looked = probes.slice(0, PUBLIC_LIMITS.importProbes);
  // The root package.json as the pull request leaves it; its lockfile says how to install.
  const packageJson = assembled.head["package.json"] ?? assembled.known["package.json"];
  const lockfiles =
    packageJson === undefined
      ? Promise.resolve([])
      : Promise.all(
          LOCKFILES.map(([path]) => isThere(from, link, path).then((yes) => (yes ? [path] : []))),
        );
  const found = await Promise.all(looked.map((probe) => firstThere(from, link, probe.candidates)));
  for (const hit of found) if (hit) assembled.known[hit[0]] = hit[1];
  // A JavaScript module's types may be declared beside it (`server.js`, `server.d.ts`): read those too.
  const typings = found
    .map((hit) => hit && /\.(?:m|c)?jsx?$/.exec(hit[0]) && hit[0])
    .filter((path): path is string => Boolean(path))
    .map((path) =>
      path.replace(/\.(m|c)?jsx?$/, (_, kind: string | undefined) => `.d.${kind ?? ""}ts`),
    );
  const [lookups, ci] = await Promise.all([
    registryPromise,
    ciPromise,
    readAll(from, link, typings).then((texts) => Object.assign(assembled.known, texts)),
  ]);
  const partial = probes.length > looked.length;
  const maintainer = work(() =>
    parseMaintainerConfig(assembled.base[CHECKS_PATH] ?? assembled.known[CHECKS_PATH]),
  );
  const policies: Record<string, string> = {};
  let neighbors: NeighborPull[] | undefined;
  let neighborsUnavailable = false;
  if (maintainer.enabled && maintainer.disclosure) {
    const branch = facts?.defaultBranch ?? null;
    await Promise.all(
      POLICY_PATHS.map(async (path) => {
        // From the default branch, so a pull request cannot remove the rule to get past it.
        const text = await textOf(
          await from.file(link, path, branch ?? undefined),
          PUBLIC_LIMITS.fileBytes,
        );
        if (text !== null) policies[path] = text;
      }),
    );
  }
  if (maintainer.enabled && maintainer.duplicate) {
    const listed = await listOpenPulls({
      repo: `${link.owner}/${link.repo}`,
      except: link.number,
      token: token ?? undefined,
      get: fetchOpenPulls,
    });
    if ("error" in listed) neighborsUnavailable = true;
    else neighbors = listed.pulls;
  }
  const agent = facts ? work(() => agentOf({ author: facts.author, body: facts.body })) : null;
  const pull = {
    number: link.number,
    title: facts?.title.slice(0, 300) ?? `Pull request #${link.number}`,
    body: facts?.body ?? "",
    author: facts?.author ?? "",
    agent,
  };
  const extra = { pull, neighbors, neighborsUnavailable, policies };
  let rows = work(() => publicRows({ diff, assembled, partial, ...extra }));
  // The fast parser lags behind TypeScript; before a parse error is called red, TypeScript's own parser must agree.
  if (rows.some((row) => row.id === "parse" && row.status === "fail")) {
    const ts = await serverTs().catch(() => null);
    if (ts)
      rows = work(() =>
        publicRows({ diff, assembled, partial, parse: tsParseCheck(ts), ...extra }),
      );
  }
  rows = work(() => {
    const judged =
      added.length > 0 && toCheck.length > 0
        ? replaceSafetyRow(
            rows,
            applyLookupsToSafety(safetyFindings(files, edits), files, edits, lookups, npmrc),
          )
        : rows;
    const claims = facts && ci ? claimsVsCi(facts.body, ci) : null;
    return claims ? [...judged, claims] : judged;
  });

  const notes: string[] = [];
  if (diff.length > PUBLIC_LIMITS.changedFiles)
    notes.push(
      `This page reads the first ${PUBLIC_LIMITS.changedFiles} of the ${diff.length} changed files.`,
    );
  if (partial)
    notes.push(
      `The change imports more files than this page looks for (${PUBLIC_LIMITS.importProbes}); the rest are not judged.`,
    );
  const installed = (await lockfiles).flat();
  return work(() => ({
    ok: true,
    pull: {
      owner: link.owner,
      repo: link.repo,
      number: link.number,
      title: facts?.title.slice(0, 300) ?? `Pull request #${link.number}`,
      author: facts?.author ?? "",
      agent,
      state: facts?.state ?? null,
      changedFiles: diff.length,
    },
    setup: {
      install: installOf(packageJson, installed),
      branch: facts?.defaultBranch ?? null,
    },
    rows,
    verdict: verdictOf(rows),
    notChecked: assembled.notChecked,
    notes,
    ci: ci?.line ?? "",
    checkedAt: new Date(now).toISOString(),
    // Each file opens its change on the pull request's Files tab.
    map: changeMap(diff.slice(0, PUBLIC_LIMITS.changedFiles), rows).map((folder) => ({
      ...folder,
      files: folder.files.map((file) => ({
        ...file,
        link: pullFileLink(
          { repo: `${link.owner}/${link.repo}`, number: link.number },
          file.path,
          file.line,
        ),
      })),
    })),
  }));
}
