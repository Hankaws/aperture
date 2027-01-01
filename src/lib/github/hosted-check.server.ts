/**
 * The hosted check on pull requests, server-only. An account on Pro or Team turns it on for a
 * repository: Aperture adds a webhook there with that account's GitHub token, GitHub calls
 * `/api/github/hook` on each push to a pull request, and the check answers with a commit status
 * and, when it found something, one comment. A rule on the default branch, if asked for, keeps
 * a pull request without a green status from being merged.
 *
 * What goes wrong is said on the pull request as an error. It is never left looking like a pass.
 */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Sql } from "../db.ts";
import { authorizeHostedPrCheck } from "../billing/enforcement.server.ts";
import { isRecord } from "../guards.ts";
import { overLimit } from "../security/rate-limit.ts";
import { readBytes } from "../security/read-capped.ts";
import { decryptSecret, encryptSecret } from "../security/secrets.server.ts";
import {
  HOSTED_CONTEXT,
  HOSTED_HOOK_PATH,
  HOSTED_RULESET,
  hostedComment,
  hostedResult,
  isRepoName,
  pullEvent,
  statusDescription,
  type HostedRepo,
  type HostedResult,
  type HostedState,
} from "./hosted-check.ts";
import { pullLinkPath, type PullLink } from "./pull-link.ts";
import {
  apiHeaders,
  Busy,
  checkFrom,
  get,
  NotDone,
  textOf,
  workOn,
  type PullSource,
} from "./public-pull.server.ts";

const API = "https://api.github.com";
/** GitHub's messages about a pull request are some tens of kilobytes. */
const MAX_PAYLOAD = 5_000_000;
const DIFF_BYTES = 8_000_000;
export const MAX_REPOS = 30;
/** How many pull requests Settings shows for each repository, and how many are kept. */
const SHOWN = 5;
const KEPT = 50;
/** A server copy's time for these checks in any minute: apart from what `/check` may take. */
const MINUTE_MS = 40_000;
/** The whole check. A host stops a function after a while, and the answer has to be out by then. */
const RUN_MS = 45_000;
/** A check that has not ended by now never will. */
const STALE_MS = 5 * 60_000;

type RepoRow = {
  id: string;
  user_id: string;
  repo_id: string | number;
  repo: string;
  private: boolean;
  hook_id: string | number | null;
  hook_secret: string | null;
  ruleset_id: string | number | null;
};

export type HostedDeps = {
  sql: Sql;
  /** Where this site is, without a slash at the end. */
  site: string;
  token: (userId: string) => Promise<string | null>;
  env?: Record<string, string | undefined>;
  wait?: (ms: number) => Promise<void>;
  runMs?: number;
};

type Failed = { ok: false; error: string };

/** This server's own database, address and saved tokens. */
export async function hostedDeps(): Promise<HostedDeps> {
  const { getSql } = await import("../db.ts");
  const { accountToken } = await import("./bot-github.server.ts");
  return {
    sql: await getSql(),
    site: (process.env.BETTER_AUTH_URL ?? "").trim().replace(/\/+$/, ""),
    token: accountToken,
  };
}

type Answer = { status: number; body: unknown };

/** One call of GitHub's API; status 0 when nothing came back. */
async function github(
  token: string,
  method: string,
  path: string,
  body?: unknown,
  redirect: RequestRedirect = "follow",
): Promise<Answer> {
  try {
    const res = await fetch(`${API}${path}`, {
      method,
      redirect,
      headers: {
        ...apiHeaders(token),
        "User-Agent": "aperture-hosted-check",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { status: 0, body: null };
  }
}

const idOf = (body: unknown): number | null =>
  isRecord(body) && typeof body.id === "number" ? body.id : null;
const messageOf = (body: unknown): string =>
  isRecord(body) && typeof body.message === "string" ? body.message.slice(0, 200) : "";

const hookUrl = (site: string, id: string) => `${site}${HOSTED_HOOK_PATH}?id=${id}`;

// ——— Turning it on and off ———

/** GitHub calls this site from outside, so its address has to be one others can reach. */
function reachable(site: string): boolean {
  try {
    const url = new URL(site);
    return url.protocol === "https:" && !/^(?:localhost|127\.|\[|0\.)/.test(url.hostname);
  } catch {
    return false;
  }
}

export type TurnedOn = {
  ok: true;
  /** The check is on, but GitHub did not add the rule. */ note?: string;
};

/** Turns the check on for a repository, or changes whether it holds back a merge there. */
export async function turnOn(
  deps: HostedDeps,
  userId: string,
  input: { repo: string; block: boolean },
): Promise<TurnedOn | Failed> {
  const { sql, site } = deps;
  const may = await authorizeHostedPrCheck(userId, { env: deps.env, database: sql });
  if (!may.ok) return { ok: false, error: may.error };
  if (!isRepoName(input.repo)) return { ok: false, error: "Write the repository as owner/name." };
  if (!reachable(site))
    return { ok: false, error: "GitHub cannot reach this site, so it cannot check pull requests." };
  const token = await deps.token(userId);
  if (!token) return { ok: false, error: "Connect GitHub first." };

  const about = await github(token, "GET", `/repos/${input.repo}`);
  if (about.status === 401)
    return { ok: false, error: "GitHub refused the token. Connect GitHub again." };
  if (about.status === 404)
    return { ok: false, error: `Your GitHub account sees no repository called ${input.repo}.` };
  const repoId = idOf(about.body);
  if (about.status !== 200 || !isRecord(about.body) || repoId === null)
    return { ok: false, error: "GitHub did not answer. Try again in a moment." };
  const name = typeof about.body.full_name === "string" ? about.body.full_name : input.repo;
  if (!isRepoName(name)) return { ok: false, error: "GitHub gave that repository another name." };
  if (!isRecord(about.body.permissions) || about.body.permissions.admin !== true)
    return { ok: false, error: `Only an admin of ${name} can add the check there.` };
  const isPrivate = about.body.private !== false;

  const [held] = await sql<RepoRow>`
    select * from hosted_check_repos where user_id = ${userId} and repo_id = ${repoId}
  `;
  let row = held;
  if (row?.hook_id) {
    const hook = await github(token, "GET", `/repos/${name}/hooks/${row.hook_id}`);
    if (hook.status !== 200 && hook.status !== 404)
      return { ok: false, error: "GitHub did not answer. Try again in a moment." };
    if (hook.status === 404) row = { ...row, hook_id: null };
  }
  if (!row?.hook_id) {
    const cleared = await clearOldHooks(deps, token, name, userId);
    if (!cleared.ok) return cleared;
    if (!row) {
      const [{ n }] = (await sql<{ n: number | string }>`
        select count(*) as n from hosted_check_repos where user_id = ${userId}
      `) as [{ n: number | string }];
      if (Number(n) >= MAX_REPOS)
        return { ok: false, error: `The check can be on for ${MAX_REPOS} repositories at once.` };
    }
    // The row first: GitHub calls as soon as it has the webhook.
    const id = row?.id ?? randomUUID();
    const secret = randomBytes(32).toString("hex");
    const sealed = encryptSecret(secret);
    [row] = await sql<RepoRow>`
      insert into hosted_check_repos (id, user_id, repo_id, repo, private, hook_secret)
      values (${id}, ${userId}, ${repoId}, ${name}, ${isPrivate}, ${sealed})
      on conflict (user_id, repo_id) do update
        set repo = excluded.repo, private = excluded.private,
            hook_secret = excluded.hook_secret, hook_id = null
      returning *
    `;
    const made = await github(token, "POST", `/repos/${name}/hooks`, {
      name: "web",
      active: true,
      events: ["pull_request"],
      config: { url: hookUrl(site, row!.id), content_type: "json", insecure_ssl: "0", secret },
    });
    const hookId = idOf(made.body);
    if (made.status !== 201 || hookId === null) {
      if (!held) await sql`delete from hosted_check_repos where id = ${row!.id}`;
      return {
        ok: false,
        error:
          made.status === 403 || made.status === 404
            ? "Your GitHub token may not add a webhook there. Connect with GitHub again, or give the token Webhooks on Read and write."
            : `GitHub did not add the webhook${made.status ? ` (${made.status})` : ""}. Try again in a moment.`,
      };
    }
    await sql`update hosted_check_repos set hook_id = ${hookId} where id = ${row!.id}`;
  }

  const rule = input.block
    ? await addRule(deps, token, name, row!)
    : await removeRule(deps, token, name, row!);
  return rule.ok ? { ok: true } : { ok: true, note: rule.error };
}

/**
 * Webhooks of this site that are there already: another account's is left alone, and it checks
 * every pull request, so a second one is not added. One that no account knows any more goes.
 */
async function clearOldHooks(
  deps: HostedDeps,
  token: string,
  repo: string,
  userId: string,
): Promise<{ ok: true } | Failed> {
  const listed = await github(token, "GET", `/repos/${repo}/hooks?per_page=100`);
  if (listed.status !== 200 || !Array.isArray(listed.body))
    return {
      ok: false,
      error:
        listed.status === 403 || listed.status === 404
          ? "Your GitHub token may not see the webhooks there. Connect with GitHub again, or give the token Webhooks on Read and write."
          : "GitHub did not answer. Try again in a moment.",
    };
  const ours = hookUrl(deps.site, "");
  for (const hook of listed.body as unknown[]) {
    const url = isRecord(hook) && isRecord(hook.config) ? hook.config.url : null;
    if (typeof url !== "string" || !url.startsWith(ours)) continue;
    const [owner] = await deps.sql<{ user_id: string }>`
      select user_id from hosted_check_repos where id = ${url.slice(ours.length)}
    `;
    if (owner && owner.user_id !== userId)
      return { ok: false, error: `Somebody else already turned the check on for ${repo}.` };
    await github(token, "DELETE", `/repos/${repo}/hooks/${idOf(hook)}`);
  }
  return { ok: true };
}

/** The rule on the default branch: no merge without this check's green. */
async function addRule(
  deps: HostedDeps,
  token: string,
  repo: string,
  row: RepoRow,
): Promise<{ ok: true } | Failed> {
  const listed = await github(
    token,
    "GET",
    `/repos/${repo}/rulesets?per_page=100&includes_parents=false`,
  );
  const there = Array.isArray(listed.body)
    ? listed.body.find((rule: unknown) => isRecord(rule) && rule.name === HOSTED_RULESET)
    : undefined;
  let id = idOf(there);
  // One somebody switched off on GitHub is there, but holds nothing back.
  const wanted = {
    name: HOSTED_RULESET,
    target: "branch",
    enforcement: "active",
    conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
    rules: [
      {
        type: "required_status_checks",
        parameters: {
          strict_required_status_checks_policy: false,
          do_not_enforce_on_create: true,
          required_status_checks: [{ context: HOSTED_CONTEXT }],
        },
      },
    ],
  };
  const made = await github(
    token,
    id === null ? "POST" : "PUT",
    `/repos/${repo}/rulesets${id === null ? "" : `/${id}`}`,
    wanted,
  );
  id = made.status === 200 || made.status === 201 ? idOf(made.body) : null;
  await deps.sql`update hosted_check_repos set ruleset_id = ${id} where id = ${row.id}`;
  if (id !== null) return { ok: true };
  return {
    ok: false,
    error:
      made.status === 403
        ? `The check is on, but GitHub did not add the rule that holds back a merge. In a private repository that takes a paid GitHub plan. GitHub said: ${messageOf(made.body) || "403"}`
        : "The check is on, but GitHub did not add the rule that holds back a merge. Try again, or require the check yourself in the repository's branch rules.",
  };
}

async function removeRule(
  deps: HostedDeps,
  token: string,
  repo: string,
  row: RepoRow,
): Promise<{ ok: true } | Failed> {
  if (!row.ruleset_id) return { ok: true };
  const gone = await github(token, "DELETE", `/repos/${repo}/rulesets/${row.ruleset_id}`);
  if (gone.status !== 204 && gone.status !== 404)
    return {
      ok: false,
      error: `GitHub did not remove the rule "${HOSTED_RULESET}". Remove it at https://github.com/${repo}/settings/rules, or it goes on holding back merges.`,
    };
  await deps.sql`update hosted_check_repos set ruleset_id = null where id = ${row.id}`;
  return { ok: true };
}

/** Takes the rule and the webhook off GitHub; says which repository still has one of them. */
async function takeOff(token: string | null, row: RepoRow): Promise<boolean> {
  if (!token) return false;
  const calls: Promise<Answer>[] = [];
  if (row.ruleset_id)
    calls.push(github(token, "DELETE", `/repos/${row.repo}/rulesets/${row.ruleset_id}`));
  if (row.hook_id) calls.push(github(token, "DELETE", `/repos/${row.repo}/hooks/${row.hook_id}`));
  return (await Promise.all(calls)).every(({ status }) => status === 204 || status === 404);
}

const LEFT = (repo: string) =>
  `The check is off, but GitHub did not let Aperture tidy up. Remove the rule at https://github.com/${repo}/settings/rules and the webhook at https://github.com/${repo}/settings/hooks.`;

/** Works without a plan too: whoever stops paying must be able to let the merges through again. */
export async function turnOff(
  deps: HostedDeps,
  userId: string,
  id: string,
): Promise<TurnedOn | Failed> {
  const [row] = await deps.sql<RepoRow>`
    delete from hosted_check_repos where id = ${id} and user_id = ${userId} returning *
  `;
  if (!row) return { ok: true };
  const clean = await takeOff(await deps.token(userId).catch(() => null), row);
  return clean ? { ok: true } : { ok: true, note: LEFT(row.repo) };
}

/**
 * Before an account lets go of its GitHub token, or goes itself: without the token nothing could
 * answer a pull request, and the rule would hold every merge back. Hands over what to run once
 * the rows are gone or may go.
 */
export async function leaveGithub(
  deps: HostedDeps,
  userId: string,
): Promise<(token: string | null) => Promise<void>> {
  const rows = await deps.sql<RepoRow>`
    select * from hosted_check_repos where user_id = ${userId}
  `;
  return async (token) => {
    await Promise.all(rows.map((row) => takeOff(token, row)));
    if (rows.length > 0) await deps.sql`delete from hosted_check_repos where user_id = ${userId}`;
  };
}

/** What Settings shows. */
export async function listHosted(deps: HostedDeps, userId: string): Promise<HostedRepo[]> {
  const repos = await deps.sql<RepoRow>`
    select * from hosted_check_repos where user_id = ${userId} order by lower(repo)
  `;
  const pulls = await deps.sql<{
    repo_row: string;
    number: number;
    state: HostedState | "running";
    summary: string;
    at: string | Date;
  }>`
    select repo_row, number, state, summary, at from (
      select p.repo_row, p.number, p.state, p.summary, coalesce(p.finished_at, p.started_at) as at,
             row_number() over (partition by p.repo_row order by p.started_at desc) as place
        from hosted_check_pulls p join hosted_check_repos r on r.id = p.repo_row
       where r.user_id = ${userId}
    ) newest where place <= ${SHOWN} order by at desc
  `;
  return repos.map((row) => ({
    id: row.id,
    repo: row.repo,
    blocks: row.ruleset_id !== null,
    pulls: pulls
      .filter((pull) => pull.repo_row === row.id)
      .map(({ number, state, summary, at }) => {
        const when = new Date(at);
        const lost = state === "running" && Date.now() - when.getTime() > STALE_MS;
        return {
          number,
          state: lost ? ("error" as const) : state,
          summary: lost ? "This check did not finish. Check it again." : summary,
          at: when.toISOString(),
        };
      }),
  }));
}

// ——— GitHub's message ———

function signedBy(secret: string, body: Uint8Array, signature: string | null): boolean {
  if (!signature) return false;
  const expected = Buffer.from(
    `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
    "utf8",
  );
  const got = Buffer.from(signature, "utf8");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/**
 * Answers GitHub at once, as it waits ten seconds, and checks afterwards (`later`). Nothing in the
 * message is believed before its signature fits the secret of that one repository.
 */
export async function handleHook(
  deps: HostedDeps,
  request: Request,
  later: (work: Promise<unknown>) => void,
): Promise<Response> {
  const say = (status: number, body: Record<string, unknown>) =>
    Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return say(404, { error: "Unknown webhook." });
  const [row] = await deps.sql<RepoRow>`select * from hosted_check_repos where id = ${id}`;
  const secret = decryptSecret(row?.hook_secret ?? null);
  if (!row || !secret) return say(404, { error: "Unknown webhook." });
  const body = await readBytes(request, MAX_PAYLOAD);
  if (body === null) return say(413, { error: "Too large." });
  if (!signedBy(secret, body, request.headers.get("x-hub-signature-256")))
    return say(401, { error: "The signature does not fit." });
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    return say(400, { error: "Not JSON." });
  }
  const event = pullEvent(request.headers.get("x-github-event"), payload);
  if (!event || event.repoId !== Number(row.repo_id)) return say(200, { checking: false });
  // A signed delivery can still be old. Only the current GitHub API can establish the
  // repository name and visibility; do not restore an old slug or privacy flag from a replay.
  later(runCheck(deps, row, event.number, event.headSha, event.repo));
  return say(202, { checking: true });
}

// ——— The check ———

/** The head, base commit, or base branch moved while reading the pull request. */
class Moved extends Error {}

/** No trustworthy PR/repository binding: never send a status or comment to this route. */
class UnboundPull extends NotDone {}

type Pull = {
  facts: NonNullable<Awaited<ReturnType<PullSource["pull"]>>["facts"]>;
  sha: string;
  baseSha: string;
  baseRef: string;
  repo: string;
  private: boolean;
};

const commitSha = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{40}$/.test(value);

/** A PR is identified by its number and the immutable ID of its base repository, not its slug. */
async function readPull(token: string, link: PullLink, repoId: RepoRow["repo_id"]): Promise<Pull> {
  const { status, body } = await github(
    token,
    "GET",
    `/repos/${link.owner}/${link.repo}/pulls/${link.number}`,
  );
  if (status === 401)
    throw new UnboundPull(
      "GitHub refused the saved token. Connect GitHub again in Aperture's Settings.",
    );
  if (status === 404)
    throw new UnboundPull(
      "The GitHub account that turned this check on cannot see this pull request.",
    );
  if (status !== 200 || !isRecord(body)) throw new UnboundPull(NO_ANSWER);
  const head = isRecord(body.head) ? body.head.sha : null;
  const base = isRecord(body.base) ? body.base : {};
  const repository = isRecord(base.repo) ? base.repo : {};
  const name = repository.full_name;
  const id = repository.id;
  const asked = `${link.owner}/${link.repo}`;
  if (
    typeof id !== "number" ||
    !Number.isSafeInteger(id) ||
    id < 1 ||
    id !== Number(repoId) ||
    typeof name !== "string" ||
    !isRepoName(name) ||
    name.toLowerCase() !== asked.toLowerCase() ||
    typeof repository.private !== "boolean" ||
    typeof repository.default_branch !== "string" ||
    repository.default_branch.length === 0 ||
    body.number !== link.number ||
    !commitSha(head) ||
    !commitSha(base.sha) ||
    typeof base.ref !== "string" ||
    base.ref.length === 0 ||
    (body.state !== "open" && body.state !== "closed")
  ) {
    throw new UnboundPull(
      "GitHub did not confirm this repository and pull request. No check result was sent to GitHub. Check the repository in Aperture's Settings.",
    );
  }
  return {
    sha: head,
    baseSha: base.sha,
    baseRef: base.ref,
    repo: name,
    private: repository.private,
    facts: {
      title: String(body.title ?? ""),
      author: isRecord(body.user) ? String(body.user.login ?? "") : "",
      owner: link.owner,
      repo: link.repo,
      state: body.merged === true ? "merged" : body.state === "closed" ? "closed" : "open",
      body: typeof body.body === "string" ? body.body : "",
      defaultBranch: repository.default_branch,
      headSha: head,
    },
  };
}

/** A PR diff is not pinned by its URL. Both ends and the base ref must still agree. */
function samePull(expected: Pull, current: Pull): void {
  if (
    current.repo.toLowerCase() !== expected.repo.toLowerCase() ||
    current.private !== expected.private ||
    current.facts.state !== "open"
  ) {
    throw new UnboundPull(
      "The repository or pull request changed while it was checked. Check it again.",
    );
  }
  if (
    current.sha !== expected.sha ||
    current.baseSha !== expected.baseSha ||
    current.baseRef !== expected.baseRef ||
    current.facts.defaultBranch !== expected.facts.defaultBranch
  )
    throw new Moved();
}

const NO_ANSWER =
  "GitHub did not answer, so this was not checked. Check it again in Aperture's Settings, or push again.";

/** The pull request at one commit, read from GitHub's API with the account's token. */
function apiSource(
  token: string,
  asked: PullLink,
  repoId: RepoRow["repo_id"],
  expected: Pull,
): PullSource {
  const sha = expected.sha;
  const headers = apiHeaders(token, "application/vnd.github.raw+json");
  return {
    missing: "GitHub shows no such pull request.",
    withoutCi: true,
    async pull() {
      const res = await get(
        `${API}/repos/${asked.owner}/${asked.repo}/pulls/${asked.number}`,
        apiHeaders(token, "application/vnd.github.diff"),
      );
      if (res?.status === 406 || res?.status === 422)
        return { diff: { error: "large" }, facts: null, headSha: sha };
      if (res?.status !== 200) throw new NotDone(NO_ANSWER);
      const text = await textOf(res, DIFF_BYTES);
      // GitHub gives the current diff, including the current base. Do not mix snapshots.
      const current = await readPull(token, asked, repoId);
      samePull(expected, current);
      return {
        diff: text === null ? { error: "large" } : { text },
        facts: current.facts,
        headSha: sha,
      };
    },
    async file(link, path, branch) {
      const file = path.split("/").map(encodeURIComponent).join("/");
      // Policy reads from the base branch can be pinned to its observed commit, too.
      const ref = branch === expected.baseRef ? expected.baseSha : (branch ?? sha);
      const url = `${API}/repos/${link.owner}/${link.repo}/contents/${file}?ref=${encodeURIComponent(ref)}`;
      let res = await get(url, headers);
      if (!res || res.status >= 500) res = await get(url, headers);
      // A folder comes as a JSON list. Where code looks for a file, there is none.
      if (
        res?.status === 200 &&
        /^application\/json\b/.test(res.headers.get("content-type") ?? "")
      ) {
        await res.body?.cancel();
        return new Response(null, { status: 404 });
      }
      // Anything else is not "no such file": an import of it would be called missing.
      if (res?.status !== 200 && res?.status !== 404) {
        await res?.body?.cancel();
        throw new NotDone(NO_ANSWER);
      }
      return res;
    },
  };
}

type Done = { result: HostedResult; rows: Parameters<typeof hostedResult>[0] };

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function judge(
  deps: HostedDeps,
  token: string,
  link: PullLink,
  repoId: RepoRow["repo_id"],
  expected: Pull,
): Promise<Done> {
  for (let tries = 0; ; tries += 1) {
    try {
      const found = await checkFrom(
        apiSource(token, link, repoId, expected),
        link,
        token,
        Date.now(),
        workOn(undefined, MINUTE_MS),
      );
      if (!found.ok) return { result: { state: "error", summary: found.error }, rows: [] };
      return { result: hostedResult(found.rows, found.notChecked), rows: found.rows };
    } catch (error) {
      if (!(error instanceof Busy) || tries === 2) throw error;
      await (deps.wait ?? pause)(8_000);
    }
  }
}

function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new NotDone(
            "This pull request takes too long to check here. Agent Check reads any size in the repository's own CI.",
          ),
        ),
      ms,
    );
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Checks one pull request and says on GitHub how it went. `headSha` is the commit GitHub's message
 * named for the local record; a status or comment requires a corroborated provider identity.
 * Never throws.
 */
export async function runCheck(
  deps: HostedDeps,
  row: RepoRow,
  number: number,
  headSha: string | null,
  requestedRepo = row.repo,
): Promise<void> {
  const { sql } = deps;
  const [owner, repo] = requestedRepo.split("/") as [string, string];
  const link: PullLink = { owner, repo, number };
  const runId = randomUUID();
  let token: string | null = null;
  let sha = headSha;
  const binding: { pull: Pull | null } = { pull: null };
  let active = true;
  const assertActive = () => {
    if (!active) throw new NotDone("The check already ended.");
  };
  const page = () =>
    binding.pull && !binding.pull.private ? `${deps.site}/check?pr=${pullLinkPath(link)}` : null;
  const status = async (at: string, state: HostedState | "pending", summary: string) =>
    binding.pull !== null &&
    token !== null &&
    (
      await github(
        token,
        "POST",
        `/repos/${binding.pull.repo}/statuses/${at}`,
        {
          state,
          context: HOSTED_CONTEXT,
          description: statusDescription(summary),
          ...(page() ? { target_url: page() } : {}),
        },
        "error",
      )
    ).status === 201;

  let done: Done;
  try {
    await sql`
      insert into hosted_check_pulls (repo_row, number, run_id, head_sha, state)
      values (${row.id}, ${number}, ${runId}, ${sha}, 'running')
      on conflict (repo_row, number) do update
        set run_id = excluded.run_id, head_sha = excluded.head_sha, state = 'running',
            summary = '', started_at = now(), finished_at = null
    `;
    token = await deps.token(row.user_id);
    if (!token) throw new NotDone("GitHub is not connected in Aperture any more.");
    const busy = await overLimit("hostedCheck", row.user_id);
    if (busy) throw new NotDone(busy);
    done = await inTime(
      (async () => {
        // A push or a retarget can arrive while the diff is being read. Check the current
        // head and base together, and do not publish against an unverified repository.
        for (let tries = 0; tries < 4; tries += 1) {
          const current = await readPull(token!, link, row.repo_id);
          assertActive();
          if (current.facts.state !== "open")
            throw new UnboundPull("The pull request is no longer open.");
          binding.pull = current;
          sha = current.sha;
          if (current.repo !== row.repo || current.private !== row.private) {
            await sql`
              update hosted_check_repos set repo = ${current.repo}, private = ${current.private}
               where id = ${row.id}
            `;
          }
          assertActive();
          const may = await authorizeHostedPrCheck(row.user_id, { env: deps.env, database: sql });
          assertActive();
          if (!may.ok) throw new NotDone(may.error);
          await status(sha, "pending", "Checking this pull request");
          try {
            let judged: Done;
            try {
              judged = await judge(deps, token!, link, row.repo_id, current);
            } catch (error) {
              if (error instanceof Moved || error instanceof UnboundPull) throw error;
              // Even an unsuccessful file/diff read is not permission to write into a slug
              // that no longer identifies this repository.
              assertActive();
              samePull(current, await readPull(token!, link, row.repo_id));
              assertActive();
              throw error;
            }
            assertActive();
            // File reads may take time too. Confirm the snapshot again before a verdict.
            samePull(current, await readPull(token!, link, row.repo_id));
            assertActive();
            return judged;
          } catch (error) {
            if (!(error instanceof Moved)) throw error;
            assertActive();
            await status(
              sha,
              "error",
              "The head or base changed before this pull request was checked",
            );
          }
        }
        throw new NotDone("New commits came in faster than they could be checked. Push again.");
      })(),
      deps.runMs ?? RUN_MS,
    );
  } catch (error) {
    active = false;
    if (error instanceof UnboundPull) binding.pull = null;
    if (!(error instanceof NotDone))
      console.error("[hosted-check] failed", error instanceof Error ? error.name : "unknown");
    const summary =
      error instanceof NotDone
        ? error.message
        : "Something went wrong in Aperture. Check it again.";
    done = { result: { state: "error", summary }, rows: [] };
  }

  active = false;
  try {
    let { result } = done;
    const said = sha ? await status(sha, result.state, result.summary) : false;
    if (!said && token && binding.pull)
      result = {
        state: result.state === "failure" ? "failure" : "error",
        summary: `${result.summary}. GitHub did not take the result: the account may no longer push to this repository.`,
      };
    // Only the newest check of a pull request is kept, and only that one writes the comment.
    const [mine] = await sql<{ comment_id: string | number | null }>`
      update hosted_check_pulls
         set state = ${result.state}, summary = ${result.summary}, head_sha = ${sha},
             finished_at = now()
       where repo_row = ${row.id} and number = ${number} and run_id = ${runId}
      returning comment_id
    `;
    if (!mine) return;
    await sql`
      delete from hosted_check_pulls where repo_row = ${row.id} and number in (
        select number from hosted_check_pulls where repo_row = ${row.id}
         order by started_at desc offset ${KEPT}
      )
    `;
    if (token && sha && said && binding.pull)
      await comment(
        deps,
        token,
        { ...row, repo: binding.pull.repo, private: binding.pull.private },
        number,
        { ...done, sha, page: page() },
        mine,
      );
  } catch (error) {
    console.error("[hosted-check] not saved", error instanceof Error ? error.name : "unknown");
  }
}

/** One comment for each pull request: made when there is something to say, then written over. */
async function comment(
  deps: HostedDeps,
  token: string,
  row: RepoRow,
  number: number,
  done: Done & { sha: string; page: string | null },
  kept: { comment_id: string | number | null },
): Promise<void> {
  const found = done.rows.some((r) => r.status === "fail" || r.status === "warn");
  if (!found && !kept.comment_id) return;
  const body = hostedComment({
    result: done.result,
    rows: done.rows,
    headSha: done.sha,
    site: deps.site,
    link: done.page,
  });
  if (kept.comment_id) {
    const path = `/repos/${row.repo}/issues/comments/${kept.comment_id}`;
    const { status } = await github(token, "PATCH", path, { body }, "error");
    // Somebody deleted it: a new one only when there is something to say.
    if (status !== 404 || !found) return;
  }
  const made = await github(
    token,
    "POST",
    `/repos/${row.repo}/issues/${number}/comments`,
    { body },
    "error",
  );
  const id = made.status === 201 ? idOf(made.body) : null;
  if (id !== null)
    await deps.sql`
      update hosted_check_pulls set comment_id = ${id}
       where repo_row = ${row.id} and number = ${number}
    `;
}

/** Check a pull request now: one that was open before the check was turned on, or one that failed. */
export async function checkNow(
  deps: HostedDeps,
  userId: string,
  input: { id: string; number: number },
  later: (work: Promise<unknown>) => void,
): Promise<{ ok: true } | Failed> {
  const may = await authorizeHostedPrCheck(userId, { env: deps.env, database: deps.sql });
  if (!may.ok) return { ok: false, error: may.error };
  const [row] = await deps.sql<RepoRow>`
    select * from hosted_check_repos where id = ${input.id} and user_id = ${userId}
  `;
  if (!row) return { ok: false, error: "The check is not on for that repository." };
  const token = await deps.token(userId);
  if (!token) return { ok: false, error: "Connect GitHub first." };
  // Asked first, so a number that is no pull request leaves no line behind.
  const [owner, repo] = row.repo.split("/") as [string, string];
  try {
    const { sha, facts } = await readPull(
      token,
      { owner, repo, number: input.number },
      row.repo_id,
    );
    if (facts.state !== "open") return { ok: false, error: `#${input.number} is not open.` };
    later(runCheck(deps, row, input.number, sha));
    return { ok: true };
  } catch (error) {
    if (!(error instanceof NotDone)) throw error;
    return { ok: false, error: `Aperture could not read pull request #${input.number}.` };
  }
}
