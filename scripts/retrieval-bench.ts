/**
 * Retrieval benchmark over this repository.
 *
 *   node --experimental-strip-types scripts/retrieval-bench.ts [--held-out | --history]
 *   npm run bench:search [-- --update]
 *
 * The second is what CI runs. It asks both sets of the code as it was at one commit, so
 * only a change to the search can move the numbers, never a file someone added, and it
 * fails when fewer questions are answered than `retrieval-baseline.json` says.
 *
 * Measures whether `semantic_search` puts the file that answers a question in
 * front of the agent. The questions were written before either the baseline or
 * any change was measured, and are split in two:
 *
 * - DEV is what ranking changes were tuned against, together with past changes
 *   (`--history`): 18 questions are too few to tell a better ranking from luck.
 * - HELD_OUT was not looked at while tuning. Its numbers are the honest ones.
 *
 * Bias worth stating: the same person wrote the questions and the ranker, and
 * knows this codebase. Phrasing avoids the target's identifiers where a person
 * asking would not use them, but the split is the real guard against overfit.
 * Re-running after a change is meaningful; comparing against other benchmarks
 * is not.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { filesAt, git, readAt } from "../packages/agent-check/src/git.ts";
import { filesAbout, indexFiles } from "../src/lib/indexer/search.ts";

type Case = { q: string; expect: string[] };

const L = "src/lib/";
const C = "src/components/ide/";

export const DEV: Case[] = [
  {
    q: "where does the editor save the workspace in the browser",
    expect: [`${L}workspace/store.ts`],
  },
  {
    q: "decide whether to run the tests after the agent edits files",
    expect: [`${L}sandbox/auto-verify.ts`],
  },
  { q: "which npm scripts may the agent execute", expect: [`${L}sandbox/policy.ts`] },
  {
    q: "remove api keys and passwords before text reaches the model",
    expect: [`${L}security/redact.ts`],
  },
  {
    q: "two devices changed the project at the same time",
    expect: [`${L}workspace/sync.ts`, `${L}workspace/sync.api.ts`],
  },
  {
    q: "find imports that point at files which don't exist",
    expect: [`${L}workspace/module-graph.ts`],
  },
  { q: "pricing plans and what each tier includes", expect: [`${L}billing/plans.ts`] },
  { q: "download a repository archive from github", expect: [`${L}github/api.ts`] },
  { q: "summarize older conversation turns to save context", expect: [`${L}agent/compact.ts`] },
  {
    q: "restore the files from before the last applied change",
    expect: [`${L}workspace/checkpoint.ts`, `${L}workspace/store.ts`],
  },
  {
    q: "inline autocomplete suggestion shown in grey while typing",
    expect: [`${L}editor/ghost-text.ts`, `${L}agent/tab.server.ts`],
  },
  {
    q: "json-rpc protocol for external coding agents",
    expect: [`${L}acp/protocol.ts`, `${L}acp/http.ts`, `${L}acp/session.server.ts`],
  },
  {
    q: "how many verified runs a user gets per day",
    expect: [`${L}sandbox/run.server.ts`, `${L}billing/plans.ts`],
  },
  { q: "split camelCase words when tokenizing for search", expect: [`${L}indexer/embed.ts`] },
  {
    q: "type @ to reference a file in the prompt",
    expect: [`${L}workspace/mentions.ts`, `${C}mention-popover.tsx`],
  },
  { q: "cost in cents of a model request", expect: [`${L}billing/cost.ts`] },
  {
    q: "cancel a running agent request",
    expect: [`${L}agent/run.ts`, `${L}jobs/runner.server.ts`],
  },
  {
    q: "tell the agent which libraries and colors the project already uses",
    expect: [`${L}agent/stack.ts`],
  },
];

export const HELD_OUT: Case[] = [
  {
    q: "stop someone sending too many requests in a minute",
    expect: [`${L}security/agent-guard.server.ts`],
  },
  {
    q: "check that html tags are balanced before applying",
    expect: [`${L}workspace/preview-check.ts`],
  },
  {
    q: "report syntax errors in typescript before the user applies an edit",
    expect: [`${L}workspace/syntax-check.ts`],
  },
  {
    q: "several agents working on different files of the same plan",
    expect: [`${L}agent/fanout.ts`, `${L}agent/fanout.server.ts`, `${L}agent/crew.ts`],
  },
  { q: "apply a find and replace edit to a file's contents", expect: [`${L}agent/apply-edit.ts`] },
  {
    q: "files automatically attached as context for the agent",
    expect: [`${L}agent/auto-context.ts`],
  },
  { q: "sign in with email and password", expect: [`${L}auth/email-password.ts`] },
  {
    q: "long running agent tasks that finish in the background",
    expect: [`${L}jobs/runner.server.ts`, `${L}jobs/api.ts`, `${L}jobs/use-jobs.ts`],
  },
  { q: "call the vercel api to start a sandbox", expect: [`${L}sandbox/vercel.server.ts`] },
  { q: "open a postgres connection or fall back to an embedded database", expect: [`${L}db.ts`] },
  {
    q: "commands that start with a slash in the chat box",
    expect: [`${L}agent/slash.ts`, `${C}slash-popover.tsx`],
  },
  {
    q: "click on part of the rendered page to leave a note for the agent",
    expect: [`${L}workspace/design-mode.ts`, `${C}design-pane.tsx`],
  },
  { q: "export the project as a zip file", expect: [`${L}workspace/download.ts`] },
  {
    q: "load a folder from the user's computer",
    expect: [`${L}workspace/from-local.ts`, `${L}workspace/project-files.ts`],
  },
  {
    q: "the system prompt that tells the agent how to behave",
    expect: [`${L}agent/loop.server.ts`],
  },
  {
    q: "turn a failing test into a message the agent can act on",
    expect: [`${L}sandbox/runner.ts`, `${L}sandbox/auto-verify.ts`],
  },
  { q: "keyboard shortcut to search commands", expect: [`${C}command-palette.tsx`] },
];

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SKIP = /^(node_modules|\.git|\.vercel|\.grok|dist|public|screenshots|attachments|artifacts)$/;

// The benchmark itself contains every query verbatim and would rank first
// for all of them. Tests restate the code's vocabulary and are not what
// "where does X happen" is asking for.
const searched = (path: string, bytes: number) =>
  /\.(tsx?|mjs|js|json|md|sql|css)$/.test(path) &&
  bytes < 200_000 &&
  !/lock\.json$|routeTree\.gen|\.test\.|retrieval-b/.test(path);

export function loadCommit(commit: string): Record<string, string> {
  const paths = filesAt(commit, ROOT)
    .filter((file) => searched(file.path, file.bytes))
    .map((file) => file.path)
    .filter((path) => !path.split("/").some((part) => SKIP.test(part)));
  return readAt(commit, paths, ROOT);
}

function loadRepo(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(ROOT, dir) || ROOT)) {
      if (SKIP.test(entry)) continue;
      const rel = dir ? `${dir}/${entry}` : entry;
      const st = statSync(join(ROOT, rel));
      if (st.isDirectory()) walk(rel);
      else if (searched(rel, st.size)) files[rel] = readFileSync(join(ROOT, rel), "utf8");
    }
  };
  walk("");
  return files;
}

/** What `semantic_search` shows the agent: this many files with a piece of their code, and as many by name. */
const SHOWN = 8;
const NAMED = 8;

export function score(files: Record<string, string>, cases: Case[]) {
  for (const c of cases) {
    for (const path of c.expect) {
      if (files[path] === undefined) throw new Error(`benchmark target missing: ${path}`);
    }
  }
  const t0 = performance.now();
  const index = indexFiles(files);
  const indexMs = performance.now() - t0;
  let r1 = 0,
    r3 = 0,
    r5 = 0,
    visible = 0,
    named = 0,
    mrr = 0,
    queryMs = 0;
  const misses: string[] = [];
  for (const c of cases) {
    const q0 = performance.now();
    const ranked = filesAbout(index, c.q);
    queryMs += performance.now() - q0;
    const rank = ranked.findIndex((p) => c.expect.includes(p));
    if (rank === 0) r1++;
    if (rank >= 0 && rank < 3) r3++;
    if (rank >= 0 && rank < 5) r5++;
    if (rank >= 0) mrr += 1 / (rank + 1);
    if (rank >= 0 && rank < SHOWN + NAMED) named++;
    if (rank >= 0 && rank < SHOWN) visible++;
    else misses.push(`${c.q}  →  got ${ranked.slice(0, 3).join(", ") || "nothing"}`);
  }
  const n = cases.length;
  return {
    n,
    files: Object.keys(files).length,
    indexMs: Math.round(indexMs),
    queryMs: Math.round(queryMs / n),
    "R@1": r1 / n,
    "R@3": r3 / n,
    "R@5": r5 / n,
    agentVisible: visible / n,
    orNamed: named / n,
    MRR: mrr / n,
    misses,
  };
}

/**
 * Past changes as questions: what a commit says it did, asked of the code just before it, has
 * to find a file it changed. In the words people use here, and far more of them than anyone
 * would write. The set grows with the project, so compare two runs on the same checkout.
 */
export function pastChanges(limit = 150): Array<Case & { before: string }> {
  // Housekeeping has no place in the code to find, and a subject with a file's name gives it away.
  const skip =
    /\.(tsx?|mjs|md|ya?ml)\b|^(style|chore|docs?|test|ci|merge|revert|wip)\b|prettier|format|release \d|changelog|lint|typo|type import/i;
  const log = git(
    ["log", "--no-merges", "--name-status", "--no-renames", "--format=%x01%P%x02%s%x02"],
    ROOT,
  );
  const out: Array<Case & { before: string }> = [];
  const asked = new Set<string>();
  const times = new Map<string, number>();
  for (const entry of log.split("\x01")) {
    const [before = "", subject = "", changed = ""] = entry.split("\x02");
    const expect = [
      ...changed.matchAll(/^M\t((?:src|scripts|packages|server)\/.+\.(?:tsx?|mjs))$/gm),
    ]
      .map((match) => match[1]!)
      .filter((path) => searched(path, 0));
    const q = subject
      .replace(/^(feat|fix|refactor|perf|security|build)(\([^)]*\))?!?:\s*/i, "")
      .replace(/\s*\((#\d+|Phase [\d.]+)\)\s*$/i, "")
      .trim();
    const first = expect[0];
    if (!before || !first || expect.length > 3 || skip.test(subject)) continue;
    if (q.split(/\s+/).length < 4 || asked.has(q.toLowerCase())) continue;
    // The files worked on most would otherwise be most of the questions.
    if ((times.get(first) ?? 0) >= 4) continue;
    times.set(first, (times.get(first) ?? 0) + 1);
    asked.add(q.toLowerCase());
    out.push({ q, expect, before });
    if (out.length === limit) break;
  }
  return out;
}

function history() {
  const cases = pastChanges();
  const total = { shown: 0, named: 0, top5: 0 };
  for (const { before, q, expect } of cases) {
    const files = loadCommit(before);
    const rank = filesAbout(indexFiles(files), q).findIndex((path) => expect.includes(path));
    if (rank < 0) continue;
    if (rank < 5) total.top5++;
    if (rank < SHOWN) total.shown++;
    if (rank < SHOWN + NAMED) total.named++;
  }
  console.log(
    `Past changes: the agent is shown a changed file for ${total.shown} of ${cases.length} (in the first five for ${total.top5}), and shown or told of one for ${total.named}.`,
  );
}

type Baseline = {
  /** The code both sets are asked of. */
  commit: string;
  /** Questions whose file was among the first five, shown to the agent, and shown or at least named. */
  dev: Score;
  heldOut: Score;
};
type Score = { top5: number; shown: number; named: number };

/** Both sets on the baseline's commit. Which held-out questions failed is never printed. */
function gate(update: boolean) {
  const path = join(ROOT, "scripts/retrieval-baseline.json");
  const was = JSON.parse(readFileSync(path, "utf8")) as Baseline;
  const files = loadCommit(was.commit);
  const count = (cases: Case[]): Score => {
    const result = score(files, cases);
    return {
      top5: Math.round(result["R@5"] * result.n),
      shown: Math.round(result.agentVisible * result.n),
      named: Math.round(result.orNamed * result.n),
    };
  };
  const now: Baseline = { commit: was.commit, dev: count(DEV), heldOut: count(HELD_OUT) };
  let worse = false;
  for (const [set, label, of] of [
    ["dev", "Dev", DEV.length],
    ["heldOut", "Held-out", HELD_OUT.length],
  ] as const) {
    const { top5, shown, named } = now[set];
    const { top5: hadTop5, shown: hadShown, named: hadNamed } = was[set];
    console.log(
      `${label}: the agent is shown the file for ${shown} of ${of} questions (was ${hadShown}), in the first five for ${top5} (was ${hadTop5}), and shown or told of it for ${named} (was ${hadNamed}).`,
    );
    worse ||= shown < hadShown || top5 < hadTop5 || named < hadNamed;
  }
  if (update) writeFileSync(path, `${JSON.stringify(now, null, 2)}\n`);
  else if (worse) {
    console.error(
      "Search got worse. If that is intended, run npm run bench:search -- --update and say why in the pull request.",
    );
    process.exit(1);
  }
}

/** Both numbers and misses for one set, asked of the code as it is now. */
function report(heldOut: boolean) {
  const { misses, ...metrics } = score(loadRepo(), heldOut ? HELD_OUT : DEV);
  console.log(`${heldOut ? "HELD-OUT" : "DEV"} set`);
  for (const [k, v] of Object.entries(metrics)) {
    console.log(
      `  ${k.padEnd(13)} ${typeof v === "number" && v <= 1 && !Number.isInteger(v) ? v.toFixed(3) : v}`,
    );
  }
  if (misses.length) console.log(`  not shown to agent:\n    ${misses.join("\n    ")}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const asked = (flag: string) => process.argv.includes(flag);
  if (asked("--check")) gate(asked("--update"));
  else if (asked("--history")) history();
  else report(asked("--held-out"));
}
