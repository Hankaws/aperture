/**
 * Whether a failed check was failing before the agent's edits.
 *
 * The same script runs on the project as it is, and the two outputs are compared failure by
 * failure: tests by name (Node, Vitest, Jest, Mocha), and errors by file and message (tsc,
 * ESLint). Any other output has to be the same text. "Old" is only said when all of it is
 * accounted for; where that is not certain the failure stays on the edits, as it would without
 * this. Pure, for tests.
 */
import { isTestPath } from "../runner/tampering.ts";

/** One run: what the agent was shown, and the whole log where that was cut (`runner.ts`). */
type Run = { text: string; full?: string };
type Edit = { path: string; oldText: string; newText: string };

export type Blame =
  /** It passes without the edits. */
  | { kind: "new" }
  /** Some of it was there before. */
  | { kind: "mixed"; brought: string[]; before: string[] }
  /** All of it was. `failures` is empty where the tool names none. */
  | { kind: "old"; failures: string[] }
  /** It fails without the edits too, but not provably in the same way. */
  | { kind: "unclear" };

const CLIPPED = /^… \d+ earlier characters omitted …$/m;
/** Ended from outside: what it had printed by then says nothing about the rest. */
const CUT_SHORT = /^Run failed at .* with exit code (?:124|137|143)\.$/m;
/** A failure that no test is named for. Numbers aside, it has to be in both runs. */
const UNNAMED =
  /^[⎯\s]*Unhandled (?:Error|Rejection)|^(?:Uncaught )?(?!AssertionError)\w*Error\b.*:|not found$|heap out of memory|[Cc]overage.*(?:threshold|not met)|[Mm]issing script/;

const plain = (text: string) =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split(/\r?\n/)
    // A line this long is data, not a failure's name.
    .map((line) => line.slice(0, 2_000).trimEnd());

const noTime = (name: string) => name.replace(/ \(\d+(?:\.\d+)?m?s\)$/, "");
/** Where in a file moves with every edit above it. */
const noPlace = (path: string) => path.replace(/:\d+(?::\d+)?$/, "");
const nextLine = (lines: string[], from: number) =>
  lines
    .slice(from + 1, from + 6)
    .find((line) => line.trim())
    ?.trim() ?? "";

/** What a run says failed, a name for each. The same name twice is two failures. */
export function failuresIn(output: string): string[] {
  let lines = plain(output);
  // Jest prints every failure again at the end of a long run.
  const again = lines.indexOf("Summary of all failing tests");
  if (again >= 0) lines = lines.slice(0, again);
  const found: string[] = [];
  // Why a file did not load is printed on its own, above the result that only has its name.
  const crashes = lines
    .map((line) => line.replace(/^# /, ""))
    .filter((line) => /^\w*Error\b.*:/.test(line))
    .join("; ");
  const nodeTest = (file: string, name: string) =>
    found.push(name && file.endsWith(name) ? `${name}: ${crashes}` : [file, name].join(" › "));
  const spec = lines.indexOf("✖ failing tests:");
  const mocha = lines.findIndex((line) => /^ +\d+ failing$/.test(line));
  let file = "";
  for (const [i, line] of lines.entries()) {
    let m: RegExpExecArray | null;
    if ((m = /^ *not ok \d+ - (.+)$/.exec(line))) {
      const about = lines.slice(i + 1, i + 8).map((next) => next.trim());
      if (about.includes("failureType: 'subtestsFailed'") || / # (?:TODO|SKIP)\b/i.test(m[1]!))
        continue;
      const at = about.find((next) => next.startsWith("location: "))?.slice(11, -1) ?? "";
      nodeTest(noPlace(at), m[1]!);
    } else if (spec >= 0 && i > spec && (m = /^✖ (.+)$/.exec(line))) {
      const at = /^test at (.+)$/.exec(lines[i - 1] ?? "")?.[1] ?? "";
      nodeTest(noPlace(at), noTime(m[1]!));
    } else if (spec < 0 && (m = /^\s*✖ (.+)$/.exec(line))) {
      if (!/^\d+ problems? \(/.test(m[1]!)) found.push(noTime(m[1]!));
    } else if ((m = /^ FAIL {2}(.+?)(?: \[ .+ \])?$/.exec(line))) {
      found.push(line.endsWith(" ]") ? `${m[1]}: ${nextLine(lines, i)}` : m[1]!);
    } else if ((m = /^FAIL (\S+)/.exec(line))) {
      file = m[1]!;
    } else if ((m = /^ {2}● (.+)$/.exec(line))) {
      if (/^(?:Console$|Validation |Deprecation )/.test(m[1]!)) continue;
      const whole = m[1] === "Test suite failed to run";
      found.push(`${file} › ${whole ? nextLine(lines, i) : m[1]}`);
    } else if (mocha >= 0 && i > mocha && (m = /^ +\d+\) (.+)$/.exec(line))) {
      const name = [m[1]!];
      for (let j = i + 1; !name.at(-1)!.endsWith(":") && lines[j]?.trim(); j += 1)
        name.push(lines[j]!.trim());
      found.push(name.join(" › ").replace(/:$/, ""));
    } else if ((m = /^(\S.*?)(?:\(\d+,\d+\):|:\d+:\d+ -) error (TS\d+: .+)$/.exec(line))) {
      found.push(`${m[1]}: ${m[2]}`);
    } else if (/^(?:\/|[A-Za-z]:\\)\S.*\.\w+$/.test(line)) {
      file = line;
    } else if ((m = /^ +\d+:\d+ +error +(.+)$/.exec(line))) {
      found.push(`${file}: ${m[1]!.replace(/ {2,}/g, " ")}`);
    }
  }
  return found;
}

/** How many failures the tools counted themselves, for what the names above may miss. */
function counted(lines: string[]): number {
  const count =
    /^(?:ℹ|#) fail (\d+)$|^ *Tests?(?: Files| Suites)?:? +(\d+) failed|^ +(\d+) failing$/;
  return lines.reduce((sum, line) => {
    const m = count.exec(line);
    return sum + (m ? Number(m[1] ?? m[2] ?? m[3]) : 0);
  }, 0);
}

const unnamed = (lines: string[]) =>
  new Set(lines.filter((line) => UNNAMED.test(line)).map((line) => line.replace(/\d+/g, "0")));

/** The text without what differs between two runs of the same thing. */
const steady = (lines: string[]) =>
  lines
    .filter((line) => line && !/^npm |^ +(?:Start at|Duration) /.test(line))
    .map((line) => line.replace(/\b\d+(?:\.\d+)? ?m?s\b/g, "0ms").replace(/:\d+:\d+/g, ""))
    .join("\n");

/** What is in `all` and not in `known`, each as often as it is there too many times. */
function beyond(all: string[], known: string[]): string[] {
  const left = [...known];
  return all.filter((name) => {
    const at = left.indexOf(name);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
}

/** Test files these edits did more to than add lines: an old failure in one may be another now. */
function rewrittenTests(edits: Edit[]): Edit[] {
  return edits.filter(({ path, oldText, newText }) => {
    if (!oldText || !isTestPath(path)) return false;
    const now = newText.split("\n");
    let at = 0;
    return !oldText.split("\n").every((line) => {
      at = now.indexOf(line, at) + 1;
      return at > 0;
    });
  });
}

/** Both runs failed, or `without` passed. `edits` is what the first run has and the second has not. */
export function blameFor(withEdits: Run, without: Run & { passed: boolean }, edits: Edit[]): Blame {
  if (without.passed) return { kind: "new" };
  const [now, then] = [withEdits, without].map(({ text, full }) => full ?? text) as [
    string,
    string,
  ];
  if ([now, then].some((text) => CLIPPED.test(text) || CUT_SHORT.test(text)))
    return { kind: "unclear" };
  const [lines, linesThen] = [plain(now), plain(then)];
  const [failures, before] = [failuresIn(now), failuresIn(then)];
  if (!failures.length || !before.length) {
    const same = steady(lines);
    return same.includes("\n") && same === steady(linesThen)
      ? { kind: "old", failures }
      : { kind: "unclear" };
  }
  const brought = beyond(failures, before);
  if (brought.length) return { kind: "mixed", brought, before: beyond(failures, brought) };
  const known = unnamed(linesThen);
  const rewritten = rewrittenTests(edits);
  const sure =
    counted(lines) <= counted(linesThen) &&
    [...unnamed(lines)].every((line) => known.has(line)) &&
    !failures.some((name) =>
      rewritten.some(
        ({ path, newText }) =>
          name.includes(path) || newText.includes(name.split(/ (?:›|>) /).at(-1)!),
      ),
    );
  return sure ? { kind: "old", failures } : { kind: "unclear" };
}

const ASKS_TO_FIX =
  /\b(?:fail(?:s|ed|ing|ure|ures)?|fix(?:es)?|broken|red|green|pass(?:es|ing)?|repair)\b/i;
const A_CHECK = /\b(?:tests?|specs?|suite|ci|build|lint(?:er)?|types?|type-?check|checks?)\b/i;
const SMALL =
  /^(?:a|an|the|is|are|be|to|of|in|on|at|it|its|and|or|for|with|when|that|not|no|does|should)$/;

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
    return shared >= 2 && shared * 2 > says.length;
  });
}
