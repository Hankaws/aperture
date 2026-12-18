/**
 * Checks that what is published is what was meant to ship: Aperture's
 * releases in order and on the right commits, the live site healthy and on the
 * newest release (its /api/health; APERTURE_SITE_URL for another deployment),
 * and Aperture Agent Check and Aperture Bot each released on a real build, with
 * `v1` on it, built from Aperture code as new as Aperture's live release. Rules and wording:
 * src/lib/release-verify.ts. Exits 1 when something is wrong.
 *
 *   npm run -s release:verify
 *
 * Reads public GitHub data, through the GitHub CLI when it is signed in (the person's own
 * sign-in, as release:publish uses; GITHUB_TOKEN is left out of that), else straight from the
 * API, where GITHUB_TOKEN, when set, only raises the rate limit.
 * Runs daily in CI (.github/workflows/release-verify.yml), so a half-done
 * release is reported within a day, not found by a user. It also runs when a
 * release is published, before the actions can have been rebuilt from it, so
 * an action behind a release under six hours old only warns.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseChangelog, parseHeading } from "../src/lib/changelog.ts";
import {
  judgeAction,
  judgeApp,
  judgeSite,
  report,
  builtFrom,
  releaseBuiltFrom,
  compareVersions,
  type ActionFacts,
  type Finding,
  type SiteFacts,
} from "../src/lib/release-verify.ts";
import { GH_MAX_BUFFER, GhRefused, ghRead, type GhRun } from "../src/lib/release-publish.ts";
import { ACTIONS, APERTURE, bundleInputs, root } from "./release-actions.ts";

/** The live site; APERTURE_SITE_URL checks another deployment instead. */
const SITE_URL = "https://aperturesais.grok.me";

/** The GitHub CLI with the person's own sign-in, when it is installed and can read the repository. */
function signedInGh(): GhRun | null {
  const env = { ...process.env };
  delete env.GITHUB_TOKEN;
  const run: GhRun = (args, options) =>
    execFileSync("gh", args, {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    });
  try {
    run(["api", `repos/${APERTURE}`, "--jq", ".full_name"], { maxBuffer: GH_MAX_BUFFER });
    return run;
  } catch {
    return null;
  }
}
const viaGh = signedInGh();

async function gh<T>(path: string): Promise<T | null> {
  if (viaGh) {
    try {
      return ghRead<T>(viaGh, path);
    } catch (error) {
      if (error instanceof GhRefused && /HTTP 422/.test(error.message)) return null;
      throw error;
    }
  }
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "aperture-release-verify",
  };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com/${path}`, { headers });
  if (res.status === 404 || res.status === 422) return null;
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
  return (await res.json()) as T;
}

/** The commit a tag is on, through an annotated tag object if there is one. */
async function tagCommit(repo: string, tag: string): Promise<string | null> {
  const ref = await gh<{ object: { type: string; sha: string } }>(
    `repos/${repo}/git/ref/tags/${tag}`,
  );
  if (!ref) return null;
  if (ref.object.type !== "tag") return ref.object.sha;
  const obj = await gh<{ object: { sha: string } }>(`repos/${repo}/git/tags/${ref.object.sha}`);
  return obj?.object.sha ?? null;
}

async function appFindings(): Promise<{
  findings: Finding[];
  live: { tag: string; commit: string; ageHours: number | null } | null;
}> {
  const version = (JSON.parse(readFileSync(`${root}package.json`, "utf8")) as { version: string })
    .version;
  const changelog = parseChangelog(readFileSync(`${root}CHANGELOG.md`, "utf8"))
    .sections.map((s) => parseHeading(s.title).version)
    .filter((v): v is string => v !== null);
  const releases =
    (await gh<Array<{ tag_name: string; draft: boolean; published_at?: string | null }>>(
      `repos/${APERTURE}/releases?per_page=100`,
    )) ?? [];
  const published = releases.filter((r) => !r.draft).map((r) => r.tag_name);
  const newest = [...published].sort(compareVersions).slice(0, 3);
  const versionAtTag: Record<string, string | null> = {};
  for (const tag of newest) {
    const file = await gh<{ content: string }>(
      `repos/${APERTURE}/contents/package.json?ref=${tag}`,
    );
    versionAtTag[tag] = file
      ? ((JSON.parse(Buffer.from(file.content, "base64").toString("utf8")) as { version?: string })
          .version ?? null)
      : null;
  }
  const liveTag = newest[0];
  const liveCommit = liveTag ? await tagCommit(APERTURE, liveTag) : null;
  const publishedAt = releases.find((r) => r.tag_name === liveTag)?.published_at;
  const ageHours = publishedAt ? (Date.now() - Date.parse(publishedAt)) / 3_600_000 : null;
  return {
    findings: judgeApp({ version, changelog, published, versionAtTag }),
    live:
      liveTag && liveCommit
        ? {
            tag: liveTag,
            commit: liveCommit,
            ageHours: Number.isFinite(ageHours) ? ageHours : null,
          }
        : null,
  };
}

async function actionFindings(
  spec: (typeof ACTIONS)[number],
  live: { tag: string; commit: string; ageHours: number | null } | null,
): Promise<Finding[]> {
  const latest = await gh<{ tag_name: string; body?: string | null }>(
    `repos/${spec.repo}/releases/latest`,
  );
  const latestCommit = latest ? await tagCommit(spec.repo, latest.tag_name) : null;
  const majorTag = latest?.tag_name.replace(/^(v\d+).*$/, "$1") ?? "v1";
  const majorCommit = await tagCommit(spec.repo, majorTag);
  const commit = latestCommit
    ? await gh<{ commit: { message: string } }>(`repos/${spec.repo}/commits/${latestCommit}`)
    : null;
  const message = commit?.commit.message ?? null;

  let staleFiles: string[] | null = null;
  const notes = latest?.body ?? null;
  const from = builtFrom(message) ? releaseBuiltFrom({ message, notes }) : null;
  if (from && live) {
    const compare = await gh<{ status: string; files?: Array<{ filename: string }> }>(
      `repos/${APERTURE}/compare/${from}...${live.commit}`,
    );
    if (compare) {
      if (compare.status === "behind" || compare.status === "identical") staleFiles = [];
      else {
        const inputs = await bundleInputs(spec.entries);
        staleFiles = (compare.files ?? []).map((f) => f.filename).filter((f) => inputs.has(f));
      }
    }
  }
  const facts: ActionFacts = {
    name: spec.name,
    repo: spec.repo,
    latest: latest && latestCommit ? { tag: latest.tag_name, commit: latestCommit } : null,
    major: majorCommit ? { tag: majorTag, commit: majorCommit } : null,
    message,
    notes,
    staleFiles,
    against: live?.tag ?? null,
    againstAgeHours: live?.ageHours ?? null,
  };
  return judgeAction(facts);
}

/** The live site's /api/health, read the way a visitor's browser would; null when unreachable. */
async function siteHealth(url: string): Promise<SiteFacts["health"]> {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(15_000) });
    return { status: res.status, body: (await res.json().catch(() => null)) as never };
  } catch {
    return null;
  }
}

async function main(): Promise<number> {
  const app = await appFindings();
  const findings = [...app.findings];
  const site = (process.env.APERTURE_SITE_URL ?? SITE_URL).replace(/\/$/, "");
  findings.push(
    ...judgeSite({
      url: site,
      health: await siteHealth(site),
      released: app.live
        ? { version: app.live.tag.replace(/^v/, ""), ageHours: app.live.ageHours }
        : null,
    }),
  );
  for (const spec of ACTIONS) findings.push(...(await actionFindings(spec, app.live)));
  const { text, failed } = report(findings);
  console.log(text);
  return failed ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(
      `Could not check the releases: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(2);
  },
);
