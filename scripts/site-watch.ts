/**
 * Says when the live site is down: opens one GitHub issue for an outage, which GitHub mails to
 * whoever watches the repository, and closes it once the site answers again. What to do then is in
 * docs/live-site.md. Asks to run every half hour (.github/workflows/site-watch.yml), but GitHub can
 * start it hours late.
 *
 *   npm run -s site:watch                only looks, and exits 1 when something is wrong
 *   npm run -s site:watch -- --wait 0    without the pause between tries
 *
 * With GITHUB_TOKEN and GITHUB_REPOSITORY, as in the workflow, it reports in issues and exits 0
 * once that worked. The version is not its business: release:verify looks at that every day.
 */
import { judgeSite, type SiteFacts } from "../src/lib/release-verify.ts";
import { siteHealth, siteUrl } from "./site-health.ts";

/** One slow answer is no outage: only when every try fails is something said. */
const TRIES = 3;
const MARK = "<!-- aperture-site-watch -->";
const GUIDE = "https://github.com/Hankaws/aperture/blob/main/docs/live-site.md";

type Issue = { number: number; body: string | null; pull_request?: unknown };

const url = siteUrl();
const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo } = process.env;
const waitAt = process.argv.indexOf("--wait");
const waitMs = waitAt < 0 ? 20_000 : Number(process.argv[waitAt + 1]);

function problemOf(health: SiteFacts["health"]): string | null {
  if (!health) return `The live site (${url}) cannot be reached.`;
  return judgeSite({ url, health, released: null }).find((f) => f.level === "fail")?.text ?? null;
}

async function look(): Promise<string | null> {
  for (let left = TRIES - 1; ; left -= 1) {
    const problem = problemOf(await siteHealth(url));
    if (!problem || left === 0) return problem;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
}

async function github<T>(method: string, path: string, body?: object): Promise<T> {
  const api = process.env.GITHUB_API_URL || "https://api.github.com";
  const res = await fetch(`${api}/repos/${repo}/issues${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const why =
      res.status === 403 ? ': the workflow needs "issues: write", and issues switched on' : "";
    throw new Error(`GitHub answered ${res.status} to ${method} issues${path}${why}`);
  }
  return (await res.json()) as T;
}

async function main(): Promise<number> {
  const problem = await look();
  console.log(problem ?? `The live site (${url}) is up, and its database answers.`);
  if (!token || !repo) return problem ? 1 : 0;

  // Only this workflow's own issues: anybody can open one that has the mark in it.
  const mine = await github<Issue[]>(
    "GET",
    "?state=open&creator=github-actions%5Bbot%5D&per_page=100",
  );
  const open = mine.find((issue) => !issue.pull_request && issue.body?.includes(MARK));
  if (problem && !open) {
    const now = new Date().toISOString().slice(0, 16).replace("T", " ");
    const issue = await github<Issue>("POST", "", {
      title: "The live site has a problem",
      body: `${MARK}\n${problem}\n\nSeen at ${now} UTC, ${TRIES} times in a row. What to do: ${GUIDE}\n\nThis issue closes by itself once the site answers again.`,
    });
    console.log(`Opened issue #${issue.number}.`);
  } else if (problem && open) {
    console.log(`Issue #${open.number} is open for it already.`);
  } else if (open) {
    // Closed first: should the comment fail, the next look must not find it open and say it twice.
    await github("PATCH", `/${open.number}`, { state: "closed", state_reason: "completed" });
    await github("POST", `/${open.number}/comments`, {
      body: "The site answers again, and its database too.",
    });
    console.log(`Closed issue #${open.number}.`);
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`Could not report: ${error instanceof Error ? error.message : String(error)}.`);
    process.exit(2);
  },
);
