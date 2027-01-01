/**
 * Evidence that a failed server check was already failing on the applied project.
 * Only complete assertion records of Node's, Vitest's and Jest's own test reporters are
 * comparable (the last two are read in `test-reports.ts`). Names alone,
 * unfamiliar reporters, missing summaries and interrupted runs never turn red to amber.
 * Keep diagnostic text private to the comparison; return only the test labels.
 */
import { isTestPath } from "../runner/tampering.ts";
import { jestReport, vitestReport, type Failure } from "./test-reports.ts";

type Run = { text: string; full?: string };
type Edit = { path: string; oldText: string; newText: string; deleted?: boolean };

type Evidence = {
  script: string;
  reporter: string;
  tests: number;
  suites: number;
  failures: Failure[];
};

export type Blame =
  | { kind: "new" }
  | { kind: "mixed"; brought: string[]; before: string[] }
  | { kind: "old"; failures: string[] }
  | { kind: "unclear" };

/** No path-name guess may exempt a changed test or the machinery that runs it. */
export function comparableEdits(edits: Edit[]): boolean {
  return edits.every(
    ({ path }) =>
      /^(?:src|app|lib|components|pages)\//i.test(path) &&
      /\.[cm]?[jt]sx?$/i.test(path) &&
      !isTestPath(path) &&
      !/(?:^|[/. _-])(?:tests?|specs?|fixtures?|mocks?|setup|helpers?|config|scripts?|hooks|harness)(?:[/. _-]|$)/i.test(
        path,
      ),
  );
}

const NODE =
  /^node(?: --experimental-strip-types)? --test(?: --test-reporter(?:=| )(?:tap|spec))?(?= |$)/;
// In the sandbox CI is set, so a bare `vitest` runs once and ends.
const VITEST = /^vitest(?: run| --run)?(?: --passWithNoTests)?(?= |$)/;
const JEST = /^jest(?: (?:--ci|--runInBand|-i|--passWithNoTests))*(?= |$)/;

/** Only direct Node, Vitest or Jest invocations, with conventional test selectors and no npm hooks.
 * An arbitrary command can print a valid-looking reporter while failing for another reason. */
export function comparableScript(body: string, manifest: string, script: string): boolean {
  const direct = [NODE, VITEST, JEST].map((tool) => tool.exec(body)?.[0]).find(Boolean);
  if (!direct) return false;
  const selectors = body.slice(direct.length).trim();
  if (
    selectors &&
    !selectors.split(/ +/).every((part) => {
      const path = part.replace(/^["']|["']$/g, "");
      return /^[a-zA-Z0-9_./*?-]+$/.test(path) && isTestPath(path);
    })
  )
    return false;
  try {
    const scripts = (JSON.parse(manifest) as { scripts?: Record<string, unknown> }).scripts;
    return (
      scripts?.[script] === body &&
      !Object.hasOwn(scripts, `pre${script}`) &&
      !Object.hasOwn(scripts, `post${script}`)
    );
  } catch {
    return false;
  }
}

const CLIPPED = /^… \d+ earlier characters omitted …$/m;
const SUMMARY = ["tests", "suites", "pass", "fail", "cancelled", "skipped", "todo", "duration_ms"];
const named = (at: string, name: string) => `${at.replace(/:\d+:\d+$/, "")} › ${name}`;
/** Node's inspect/YAML rendering of objects can abbreviate nested values without a full-log marker.
 * Be conservative: only exact, bounded primitive expected/actual fields establish sameness. */
function scalarField(lines: string[], prefix: string): boolean {
  const values = lines.filter((line) => line.startsWith(prefix));
  return (
    values.length === 1 &&
    /^(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null|undefined|'[^']*'|"[^"]*"),?$/i.test(
      values[0]!.slice(prefix.length),
    )
  );
}

/** Require all reporter totals once, in reporter order, and a complete final run. */
function totals(lines: string[], marker: string) {
  if (lines.length !== SUMMARY.length) return null;
  const values = lines.map((line, i) => {
    const prefix = `${marker} ${SUMMARY[i]} `;
    return line.startsWith(prefix) && /^\d+(?:\.\d+)?$/.test(line.slice(prefix.length))
      ? Number(line.slice(prefix.length))
      : NaN;
  });
  const [tests, suites, pass, fail, cancelled, skipped, todo, duration] = values as number[];
  if (
    values.slice(0, 7).some((n) => !Number.isSafeInteger(n)) ||
    !Number.isFinite(duration) ||
    cancelled ||
    skipped ||
    todo ||
    !fail ||
    tests !== pass + fail
  )
    return null;
  return { tests: tests!, suites: suites!, pass: pass!, fail: fail! };
}

/** TAP from Node 22 (the non-interactive sandbox default). Only complete assertion blocks. */
function tap(lines: string[]) {
  const start = lines.indexOf("TAP version 13");
  if (start < 0 || lines.slice(0, start).some((l) => l && !l.startsWith("> "))) return null;
  const summary = totals(lines.slice(-SUMMARY.length), "#");
  if (!summary) return null;
  const body = lines.slice(start + 1, -SUMMARY.length);
  const failures: Failure[] = [];
  let tests = 0,
    suites = 0,
    passes = 0,
    top = 0,
    plan = -1;
  for (let i = 0; i < body.length; i++) {
    const line = body[i]!;
    if (!line || /^ *# Subtest: .+$/.test(line)) continue;
    const range = /^( *)1\.\.(\d+)$/.exec(line);
    if (range) {
      if (!range[1]) {
        if (plan !== -1) return null;
        plan = Number(range[2]);
        if (i !== body.length - 1) return null;
      }
      continue;
    }
    const result = /^( *)(not ok|ok) (\d+) - (.+)$/.exec(line);
    if (!result || / # (?:TODO|SKIP)\b/i.test(result[4]!)) return null;
    const [, indent, status, number, name] = result;
    // A named failed leaf can belong to an unnamed suite; the generated suite
    // label is not stable evidence either.
    if (status === "not ok" && /<anonymous>/i.test(name!)) return null;
    if (!indent && Number(number) !== ++top) return null;
    const prefix = `${indent}  `;
    if (body[++i] !== `${prefix}---`) return null;
    const block: string[] = [];
    while (++i < body.length && body[i] !== `${prefix}...`) {
      if (!body[i]!.startsWith(prefix)) return null;
      block.push(body[i]!.slice(prefix.length));
    }
    if (i === body.length || !/^duration_ms: \d+(?:\.\d+)?$/.test(block[0] ?? "")) return null;
    const fields = block.slice(1);
    if (fields[0] === "type: 'suite'") {
      suites++;
      if (status === "ok") {
        if (fields.length !== 1) return null;
      } else if (
        fields.length !== 5 ||
        !/^location: '.+:\d+:\d+'$/.test(fields[1] ?? "") ||
        fields[2] !== "failureType: 'subtestsFailed'" ||
        !/^error: '\d+ subtests? failed'$/.test(fields[3] ?? "") ||
        fields[4] !== "code: 'ERR_TEST_FAILURE'"
      )
        return null;
      continue;
    }
    if (fields[0] !== "type: 'test'") return null;
    tests++;
    if (status === "ok") {
      if (fields.length !== 1) return null;
      passes++;
      continue;
    }
    const at = /^location: '(.+:\d+:\d+)'$/.exec(fields[1] ?? "")?.[1];
    if (
      !at ||
      fields[2] !== "failureType: 'testCodeFailure'" ||
      !fields.some((l) => l.startsWith("error: ")) ||
      !fields.includes("code: 'ERR_ASSERTION'") ||
      !fields.includes("name: 'AssertionError'") ||
      !scalarField(fields, "expected: ") ||
      !scalarField(fields, "actual: ") ||
      !fields.some((l) => l.startsWith("operator: ")) ||
      !fields.some((l) => l.startsWith("stack: "))
    )
      return null;
    failures.push({ name: named(at, name!), diagnostic: fields.join("\n") });
  }
  return plan === top &&
    tests === summary.tests &&
    suites === summary.suites &&
    passes === summary.pass &&
    failures.length === summary.fail
    ? { ...summary, failures }
    : null;
}

/** Node's explicit spec reporter has a terminal block for each failed assertion. */
function spec(lines: string[]) {
  const start = lines.indexOf("✖ failing tests:");
  if (start < SUMMARY.length + 1 || lines[start - 1] !== "") return null;
  const summary = totals(lines.slice(start - 1 - SUMMARY.length, start - 1), "ℹ");
  if (!summary) return null;
  let passes = 0,
    suites = 0,
    started = false;
  const failedNames: string[] = [];
  const opened: Array<{ indent: string; name: string }> = [];
  for (const line of lines.slice(0, start - 1 - SUMMARY.length)) {
    if (!line || (!started && line.startsWith("> "))) continue;
    started = true;
    const begin = /^( *)▶ (.+)$/.exec(line);
    if (begin) {
      opened.push({ indent: begin[1]!, name: begin[2]! });
      continue;
    }
    const end = /^( *)([✔✖]) (.+) \(\d+(?:\.\d+)?ms\)$/.exec(line);
    if (!end || (end[2] === "✖" && /<anonymous>/i.test(end[3]!))) return null;
    const suite = opened.at(-1);
    if (suite && end[1] === suite.indent) {
      if (end[3] !== suite.name) return null;
      opened.pop();
      suites++;
    } else if (end[2] === "✔") passes++;
    else failedNames.push(end[3]!);
  }
  if (
    opened.length ||
    passes !== summary.pass ||
    suites !== summary.suites ||
    failedNames.length !== summary.fail
  )
    return null;
  const failures: Failure[] = [];
  for (let i = start + 1; i < lines.length;) {
    if (!lines[i]) {
      i++;
      continue;
    }
    const at = /^test at (.+:\d+:\d+)$/.exec(lines[i++]!)?.[1];
    const name = /^✖ (.+) \(\d+(?:\.\d+)?ms\)$/.exec(lines[i++] ?? "")?.[1];
    if (!at || !name) return null;
    const block: string[] = [];
    while (i < lines.length && !lines[i]!.startsWith("test at ")) block.push(lines[i++]!);
    while (block.at(-1) === "") block.pop();
    if (
      !block[0]?.startsWith("  AssertionError [ERR_ASSERTION]:") ||
      block.at(-1) !== "  }" ||
      !scalarField(block, "    actual: ") ||
      !scalarField(block, "    expected: ") ||
      !block.some((l) => l.startsWith("    operator: ")) ||
      !block.some((l) => l.startsWith("      at ")) ||
      block.some((l) => l && !l.startsWith("  "))
    )
      return null;
    const atName = failedNames.indexOf(name);
    if (atName < 0) return null;
    failedNames.splice(atName, 1);
    failures.push({ name: named(at, name), diagnostic: [at, ...block].join("\n") });
  }
  return failures.length === summary.fail ? { ...summary, failures } : null;
}

function evidence(run: Run): Evidence | null {
  const output = run.full ?? run.text;
  if (
    CLIPPED.test(output) ||
    /lines skipped|truncated|\[Object\]|\[Array\]/i.test(output) ||
    /(?:\.\.\.|…) \d+ (?:more|lines|items|characters)/i.test(output) ||
    output.split(/\r?\n/).some((line) => line.length > 2_000)
  )
    return null;
  const lines = output.trimEnd().split(/\r?\n/);
  // An install failure, timeout, signal, or reporter without the normal failure exit proves nothing.
  const script = /^Run failed at "([^"\r\n]+)" with exit code 1\.$/.exec(lines.shift() ?? "")?.[1];
  if (!script || script === "install") return null;
  const reporter = lines.includes("TAP version 13")
    ? "tap"
    : lines.some((line) => line.startsWith(" RUN  v"))
      ? "vitest"
      : lines.at(-1)?.startsWith("Ran all test suites")
        ? "jest"
        : "spec";
  const found = { tap, spec, vitest: vitestReport, jest: jestReport }[reporter](lines);
  if (
    !found ||
    found.failures.some((f) => /<anonymous>/i.test(f.name)) ||
    new Set(found.failures.map((f) => f.name)).size !== found.failures.length
  )
    return null;
  return { script, reporter, ...found };
}

/** Avoid an extra sandbox run where the changed result alone cannot support a comparison. */
export function comparableFailure(run: Run, script: string): boolean {
  return evidence(run)?.script === script;
}

export function blameFor(withEdits: Run, without: Run & { passed: boolean }, edits: Edit[]): Blame {
  if (without.passed) return { kind: "new" };
  if (!comparableEdits(edits)) return { kind: "unclear" };
  const now = evidence(withEdits),
    then = evidence(without);
  if (
    !now ||
    !then ||
    now.script !== then.script ||
    now.reporter !== then.reporter ||
    now.tests !== then.tests ||
    now.suites !== then.suites
  )
    return { kind: "unclear" };
  // A test may be declared in a source file with an unconventional filename.
  if (
    [...now.failures, ...then.failures].some(({ name }) => {
      const file = name.split(" › ")[0]!;
      return edits.some(({ path }) => file === path || file.endsWith(`/${path}`));
    })
  )
    return { kind: "unclear" };
  const same = (f: Failure) =>
    then.failures.some((b) => b.name === f.name && b.diagnostic === f.diagnostic);
  const before = now.failures.filter(same).map((f) => f.name);
  const brought = now.failures.filter((f) => !same(f)).map((f) => f.name);
  return brought.length ? { kind: "mixed", brought, before } : { kind: "old", failures: before };
}

const ASKS_TO_FIX =
  /\b(?:fail(?:s|ed|ing|ure|ures)?|fix(?:es)?|broken|red|green|pass(?:es|ing)?|repair)\b/i;
const A_CHECK = /\b(?:tests?|specs?|suite|ci|build|lint(?:er)?|types?|type-?check|checks?)\b/i;
const SMALL =
  /^(?:a|an|the|is|are|be|to|of|in|on|at|it|its|and|or|for|with|when|that|not|no|does|should)$/;
// A one-word overlap is useful for an explicit fix request, but words like
// “test”, “fix” and “error”, or common filename extensions, are not targets.
const GENERIC_TARGET =
  /^(?:fix(?:e|es)?|repair|fail(?:ure|ing|ed)?|broken|red|green|pass(?:e|es|ing)?|test|spec|suite|ci|build|lint(?:er)?|type|check|case|code|app|function|error|bug|issue|problem|make|work|src|lib|ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
const meaningful = (word: string) =>
  word.length >= 2 && !GENERIC_TARGET.test(word) && !/^\d{1,2}$/.test(word);

/** Words as they compare: "titles" is "title", "rejects" is "reject". */
const words = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => !SMALL.test(word))
    .map((word) => word.replace(/(?<=\w{3})s$/, ""));

/**
 * The old failures the task is about: all of them when it is to make a check pass, else the
 * tests that say what was asked for. A test that is written first fails until the work is done.
 */
export function askedFor(task: string, failures: string[]): string[] {
  if (ASKS_TO_FIX.test(task) && A_CHECK.test(task)) return failures;
  const asked = new Set(words(task));
  return failures.filter((name) => {
    const says = [...new Set(words(name.split(/ (?:›|>) /).at(-1)!))];
    const shared = says.filter((word) => asked.has(word)).length;
    // “Fix login” is about a test called “login” (or auth/login.test.ts),
    // even if the request or the test's description contains just one useful word.
    const explicitTarget =
      ASKS_TO_FIX.test(task) && words(name).some((word) => meaningful(word) && asked.has(word));
    return explicitTarget || (shared >= 2 && shared * 2 > says.length);
  });
}
