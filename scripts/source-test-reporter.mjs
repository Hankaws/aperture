import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve, relative, sep, isAbsolute } from "node:path";
const SHA = /^[0-9a-f]{40}$/,
  MAX_CASES = 12000,
  MAX_SOURCE = 2 * 1024 * 1024,
  MAX_REPORT = 16 * 1024 * 1024;
const n = (x) => Number.isSafeInteger(x) && x >= 0 && x <= MAX_CASES;
const pos = (x) => Number.isSafeInteger(x) && x >= 1 && x <= 1000000;
const safePath = (x) =>
  typeof x === "string" &&
  x.length <= 512 &&
  /^(?:src|scripts|packages)\/[A-Za-z0-9_./@+ -]+\.(?:[cm]?[jt]s|tsx)$/.test(x) &&
  !x.split("/").some((p) => !p || p === "." || p === "..");
function title(x) {
  return (
    typeof x === "string" &&
    x.length > 0 &&
    x.length <= 512 &&
    !Array.from(x).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) &&
    !/(?:^|\s)(?:[A-Za-z]:[\\/]|\/(?:home|Users|tmp|private|workspace|runner|var\/tmp)\/)|(?:polar_oat_|ghp_|sk_live_)[A-Za-z0-9_-]{8,}/.test(
      x,
    )
  );
}
const hash = (bytes) =>
  createHash("sha1")
    .update("blob " + bytes.length + "\0")
    .update(bytes)
    .digest("hex");
function git(root, ...args) {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}
export function checkoutContext(cwd = process.cwd(), env = process.env) {
  const root = realpathSync(git(cwd, "rev-parse", "--show-toplevel")),
    commit = git(root, "rev-parse", "HEAD"),
    tree = git(root, "rev-parse", "HEAD^{tree}");
  if (!SHA.test(commit) || !SHA.test(tree)) throw new Error("checkout identity");
  const parents = git(root, "cat-file", "-p", "HEAD")
    .split("\n\n", 1)[0]
    .split("\n")
    .filter((l) => l.startsWith("parent "))
    .map((l) => l.slice(7));
  if (parents.length > 2 || parents.some((s) => !SHA.test(s))) throw new Error("checkout identity");
  const platform =
    process.platform === "win32"
      ? "windows"
      : process.platform === "darwin"
        ? "macos"
        : process.platform === "linux"
          ? "linux"
          : null;
  if (!platform) throw new Error("platform");
  const ci =
    env.GITHUB_ACTIONS === "true"
      ? {
          repositoryId: env.GITHUB_REPOSITORY_ID,
          runId: env.GITHUB_RUN_ID,
          attempt: env.GITHUB_RUN_ATTEMPT,
          job: env.GITHUB_JOB,
        }
      : null;
  if (
    ci &&
    (!/^[1-9]\d{0,19}$/.test(ci.repositoryId ?? "") ||
      !/^[1-9]\d{0,19}$/.test(ci.runId ?? "") ||
      !/^[1-9]\d{0,5}$/.test(ci.attempt ?? "") ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(ci.job ?? "") ||
      env.GITHUB_SHA !== commit)
  )
    throw new Error("CI identity");
  const tracked = new Map();
  for (const row of git(root, "ls-tree", "-r", "-z", "HEAD").split("\0").filter(Boolean)) {
    const m = /^(100644|100755) blob ([0-9a-f]{40})\t(.+)$/.exec(row);
    if (m && safePath(m[3])) tracked.set(m[3], m[2]);
  }
  const cache = new Map();
  const expectedFiles =
    env.APERTURE_TEST_EVIDENCE_FULL === "1"
      ? [...tracked.keys()]
          .filter((p) =>
            /^(?:scripts\/.*\.test\.mjs|src\/.*\.test\.ts|packages\/[^/]+\/src\/.*\.test\.ts)$/.test(
              p,
            ),
          )
          .sort()
      : null;
  function readSource(path) {
    const abs = resolve(root, path);
    const s = lstatSync(abs);
    if (!s.isFile() || s.size > MAX_SOURCE || realpathSync(abs) !== abs) throw new Error();
    const bytes = readFileSync(abs);
    const blob = tracked.get(path);
    const contents = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    let same = hash(bytes) === blob;
    if (!same && platform === "windows" && !/\r(?!\n)/.test(contents)) {
      same = hash(Buffer.from(contents.replace(/\r\n/g, "\n"))) === blob;
    }
    if (!same) throw new Error();
    return { sourcePath: path, sourceBlob: blob, lines: contents.split(/\r?\n/) };
  }
  function sourceFor(file, line, column) {
    if (typeof file !== "string" || !isAbsolute(file)) return null;
    const path = relative(root, resolve(file)).split(sep).join("/");
    if (!safePath(path) || !tracked.has(path)) return null;
    if (!cache.has(path)) {
      try {
        cache.set(path, readSource(path));
      } catch {
        cache.set(path, null);
      }
    }
    const src = cache.get(path);
    if (!src) return null;
    if (line !== undefined || column !== undefined) {
      if (
        !pos(line) ||
        !pos(column) ||
        line > src.lines.length ||
        column > src.lines[line - 1].length + 1
      )
        return null;
    }
    return { sourcePath: src.sourcePath, sourceBlob: src.sourceBlob };
  }
  function verifySources() {
    try {
      if (
        git(root, "rev-parse", "HEAD") !== commit ||
        git(root, "rev-parse", "HEAD^{tree}") !== tree
      )
        return false;
      for (const [path, prior] of cache) {
        if (!prior || readSource(path).sourceBlob !== prior.sourceBlob) return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  return {
    checkout: { commit, tree, parents, platform, node: process.versions.node, ci },
    sourceFor,
    expectedFiles,
    verifySources,
  };
}
const countKeys = [
  "total",
  "passed",
  "failed",
  "skipped",
  "todo",
  "cancelled",
  "suites",
  "topLevel",
];
const zero = () => Object.fromEntries(countKeys.map((k) => [k, 0]));
function summary(data) {
  const c = data?.counts;
  if (!c || typeof data.success !== "boolean") return null;
  const out = {
    total: c.tests,
    passed: c.passed,
    failed: c.failed,
    skipped: c.skipped,
    todo: c.todo,
    cancelled: c.cancelled,
    suites: c.suites,
    topLevel: c.topLevel,
  };
  if (
    !countKeys.every((k) => n(out[k])) ||
    out.total !== out.passed + out.failed + out.skipped + out.todo + out.cancelled
  )
    return null;
  return { ...out, success: data.success };
}
function sameCounts(a, b) {
  return countKeys.every((k) => a[k] === b[k]);
}
function flags(data) {
  const sk = data.skip,
    td = data.todo;
  const present = (x) => x === true || typeof x === "string";
  if (
    (sk !== undefined && sk !== false && !present(sk)) ||
    (td !== undefined && td !== false && !present(td)) ||
    (present(sk) && present(td))
  )
    return null;
  if (present(sk)) return { status: "skipped", reason: sk === true ? "" : sk };
  if (present(td)) return { status: "todo", reason: td === true ? "" : td };
  return false;
}
function failure(data) {
  const t = data?.details?.error?.failureType;
  if (["cancelledByParent", "testAborted", "testTimeoutFailure"].includes(t))
    return { status: "cancelled", reason: t };
  if (
    [
      "testCodeFailure",
      "subtestsFailed",
      "hookFailed",
      "callbackAndPromisePresent",
      "parentAlreadyFinished",
    ].includes(t)
  )
    return { status: "failed", reason: t };
  return null;
}
/** Ordered Node test:start/terminal events supply ancestry, not a guessed TAP title. */
export async function collectSourceTestEvidence(events, context) {
  const issues = new Set(),
    cases = [],
    stack = [],
    seen = new Set(),
    files = new Set(),
    fileSummaries = [],
    tally = zero(),
    fileTotals = zero();
  let final = null,
    ended = false,
    eventCount = 0;
  const issue = (x) => issues.add(x);
  if (!context?.checkout || typeof context?.sourceFor !== "function") issue("checkout_unverified");
  try {
    for await (const event of events) {
      if (++eventCount > 200000) {
        issue("event_limit");
        continue;
      }
      const type = event?.type,
        d = event?.data;
      if (!["test:start", "test:pass", "test:fail", "test:summary"].includes(type)) continue;
      if (ended) {
        issue("event_after_summary");
        continue;
      }
      if (!d || typeof d !== "object") {
        issue("invalid_event");
        continue;
      }
      if (type === "test:summary") {
        const s = summary(d);
        if (!s) {
          issue("invalid_summary");
          continue;
        }
        if (d.file !== undefined) {
          const file = context?.sourceFor?.(d.file);
          if (!file || files.has(file.sourcePath)) issue("file_summary_unverified");
          else {
            files.add(file.sourcePath);
            fileSummaries.push({ ...file, counts: s });
          }
          for (const k of countKeys) fileTotals[k] += s[k];
          continue;
        }
        if (final) {
          issue("duplicate_summary");
          continue;
        }
        final = s;
        ended = true;
        continue;
      }
      if (type === "test:start") {
        if (!n(d.nesting) || d.nesting > 32 || d.nesting !== stack.length) {
          issue("ancestry_unverified");
          continue;
        }
        const src = context?.sourceFor?.(d.file, d.line, d.column);
        if (!src || !title(d.name) || !pos(d.line) || !pos(d.column))
          issue("source_identity_unverified");
        stack.push({
          name: d.name,
          file: d.file,
          line: d.line,
          column: d.column,
          src,
          ok: Boolean(src && title(d.name) && pos(d.line) && pos(d.column)),
        });
        continue;
      }
      const depth = d.nesting,
        isSuite = d.details?.type === "suite",
        isTest = d.details?.type === "test";
      if (!n(depth) || (!isSuite && !isTest)) {
        issue("invalid_terminal");
        continue;
      }
      if (depth === 0) tally.topLevel++;
      if (isSuite) tally.suites++;
      const mark = flags(d);
      let state;
      if (mark === null) {
        issue("invalid_status");
      } else if (mark) state = mark;
      else if (type === "test:pass") state = { status: "passed", reason: null };
      else state = failure(d);
      if (!state) {
        issue("invalid_status");
      } else if (isTest) {
        tally.total++;
        tally[state.status]++;
      }
      const current = stack.at(-1);
      const matched =
        depth === stack.length - 1 &&
        current &&
        current.name === d.name &&
        current.file === d.file &&
        current.line === d.line &&
        current.column === d.column;
      if (!matched) {
        issue("ancestry_unverified");
        continue;
      }
      const path = stack.map((x) => x.name);
      stack.pop();
      if (isSuite) continue;
      if (
        !state ||
        !current.ok ||
        path.length > 16 ||
        !path.every(title) ||
        (state.reason !== null && state.reason !== "" && !title(state.reason))
      ) {
        issue("source_identity_unverified");
        continue;
      }
      if (
        type === "test:fail" &&
        d.line === 1 &&
        d.column === 1 &&
        (d.name === current.src.sourcePath ||
          isAbsolute(d.name) ||
          d.details?.error?.exitCode !== undefined)
      ) {
        issue("synthetic_file_failure");
        continue;
      }
      const item = {
        ...current.src,
        sourceLine: d.line,
        sourceColumn: d.column,
        namePath: path,
        testName: path.join(" > "),
        status: state.status,
        reason: state.reason,
      };
      const key = JSON.stringify([
        item.sourcePath,
        item.sourceLine,
        item.sourceColumn,
        item.namePath,
      ]);
      if (seen.has(key)) {
        issue("duplicate_case");
        continue;
      }
      seen.add(key);
      if (cases.length >= MAX_CASES) {
        issue("case_limit");
        continue;
      }
      cases.push(item);
    }
  } catch {
    issue("stream_unverified");
  }
  if (stack.length) issue("ancestry_unverified");
  if (
    context?.expectedFiles &&
    (context.expectedFiles.length !== files.size ||
      context.expectedFiles.some((p) => !files.has(p)))
  )
    issue("file_inventory_mismatch");
  if (context?.verifySources && !context.verifySources()) issue("source_changed_during_run");
  fileSummaries.sort((a, b) =>
    a.sourcePath < b.sourcePath ? -1 : a.sourcePath > b.sourcePath ? 1 : 0,
  );
  if (!final) issue("missing_summary");
  else if (
    !sameCounts(final, tally) ||
    !sameCounts(final, fileTotals) ||
    cases.length !== tally.total ||
    final.success !== (tally.failed === 0 && tally.cancelled === 0)
  )
    issue("count_mismatch");
  const order = (x) => JSON.stringify([x.sourcePath, x.sourceLine, x.sourceColumn, x.namePath]);
  cases.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
  return {
    version: 1,
    purpose: "source-bound-test-events",
    trust: "candidate-controlled",
    complete: issues.size === 0,
    issues: [...issues].sort(),
    checkout: context?.checkout ?? null,
    counts: final,
    fileSummaries,
    expectedFiles: context?.expectedFiles ?? null,
    cases,
  };
}
export default async function* sourceTestReporter(events) {
  let context;
  try {
    context = checkoutContext();
  } catch {
    // Unverified checkout is recorded as incomplete, never as a successful report.
  }
  let report = await collectSourceTestEvidence(events, context);
  let raw = JSON.stringify(report);
  if (Buffer.byteLength(raw) > MAX_REPORT) {
    report = {
      version: 1,
      purpose: "source-bound-test-events",
      trust: "candidate-controlled",
      complete: false,
      issues: ["report_limit"],
      checkout: report.checkout,
      counts: report.counts,
      fileSummaries: [],
      expectedFiles: null,
      cases: [],
    };
    raw = JSON.stringify(report);
  }
  yield raw + "\n";
}
