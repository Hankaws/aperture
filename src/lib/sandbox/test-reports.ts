/**
 * Vitest's and Jest's own default reports, read as evidence for `old-failures.ts`.
 * Every line has to be one the reporter is known to print, every total has to add up, and every
 * failure has to be a complete assertion on two plain values. Anything else (console output,
 * skipped or retried tests, a run that stopped at the first failure, coverage, a file that did
 * not load, an unhandled error) is null: no proof either way.
 */
export type Failure = { name: string; diagnostic: string };
export type Report = { tests: number; suites: number; failures: Failure[] };

/** A value printed whole on one line. Objects, lists and strings with a quote in them are not. */
const plain = (text: string) =>
  /^(?:[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?n?|[+-]?Infinity|NaN|true|false|null|undefined|"[^"]*")$/.test(
    text,
  );

/** "1 failed | 2 passed (3)" and "1 failed, 2 passed, 3 total": only these two kinds, adding up. */
function counts(line: string | undefined, form: RegExp): { failed: number; total: number } | null {
  const found = form.exec(line ?? "");
  if (!found) return null;
  const [failed, passed, total] = [found[1], found[2] ?? 0, found[3]].map(Number) as number[];
  return failed! > 0 && failed! + passed! === total! ? { failed: failed!, total: total! } : null;
}

/** Where "Expected" and "Received" are two plain values, the line after them; else -1. */
function valuesEnd(lines: string[], at: number): number {
  const [a, b, c, d, e] = lines.slice(at, at + 5) as (string | undefined)[];
  if (a === "- Expected" && b === "+ Received" && c === "")
    return d?.startsWith("- ") &&
      plain(d.slice(2)) &&
      e?.startsWith("+ ") &&
      plain(e.slice(2)) &&
      lines[at + 5] === ""
      ? at + 5
      : -1;
  if (a === "- Expected:" && c === "" && d === "+ Received:")
    return plain(b ?? "") && plain(e ?? "") && lines[at + 5] === "" ? at + 5 : -1;
  if (a?.startsWith("Expected: ") && b?.startsWith("Received: ") && c === "")
    return plain(a.slice(10)) && plain(b.slice(10)) ? at + 2 : -1;
  return -1;
}

const VITEST_FILES = /^ Test Files {2}(\d+) failed(?: \| (\d+) passed)? \((\d+)\)$/;
const VITEST_TESTS = /^ {6}Tests {2}(\d+) failed(?: \| (\d+) passed)? \((\d+)\)$/;
const VITEST_ADVICE = /^(?: *(?:Environment|Import|Transform|Isolate) {2}\S.*| {13}\S.*)?$/;

/** `vitest run` with its default reporter, versions 2 to 5. */
export function vitestReport(lines: string[]): Report | null {
  const start = lines.findIndex((line) => line && !line.startsWith("> "));
  if (!/^ RUN {2}v\d+\.\d+\.\d+ \/\S+$/.test(lines[start] ?? "")) return null;
  // Version 5 can end with advice on how the run could be faster. It says nothing about the tests.
  let end = lines.length;
  while (end && !lines[end - 1]!.startsWith("   Duration  ")) end--;
  if (!lines.slice(end).every((line) => VITEST_ADVICE.test(line))) return null;
  const [filesLine, testsLine, startedAt, duration] = lines.slice(Math.max(0, end - 4), end);
  const files = counts(filesLine, VITEST_FILES);
  const tests = counts(testsLine, VITEST_TESTS);
  if (
    !files ||
    !tests ||
    !/^ {3}Start at {2}\d\d:\d\d:\d\d$/.test(startedAt ?? "") ||
    !/^ {3}Duration {2}[\d.]+m?s(?: \([^()]+\))?$/.test(duration ?? "")
  )
    return null;
  const body = lines.slice(start + 1, end - 4);

  // The files, each with its own totals, and a line for each test of a file that failed.
  const failedIn = new Map<string, number>();
  let ran = 0,
    passedFiles = 0,
    crosses = 0,
    left = 0,
    i = 0;
  for (; i < body.length && !body[i]!.startsWith("⎯"); i++) {
    const line = body[i]!;
    if (!line) continue;
    const file = /^ ([✓❯]) (\S+) \((\d+) tests?(?: \| (\d+) failed)?\)(?: \d+m?s)?$/.exec(line);
    if (file) {
      const failed = Number(file[4] ?? 0);
      if (left || (file[1] === "❯") !== failed > 0 || failedIn.has(file[2]!)) return null;
      if (failed) failedIn.set(file[2]!, failed);
      else passedFiles++;
      ran += Number(file[3]);
      left = failed;
    } else if (/^ {3,}× .+ \d+ms$/.test(line)) {
      crosses++;
      if (--left < 0) return null;
    } else if (!ran || !/^ {3,}[✓❯→] .+$/.test(line) || /\((?:retry|repeat) x\d+\)/.test(line))
      return null;
  }
  if (
    left ||
    ran !== tests.total ||
    crosses !== tests.failed ||
    failedIn.size !== files.failed ||
    failedIn.size + passedFiles !== files.total ||
    body[i] !== `⎯⎯⎯⎯⎯⎯⎯ Failed Tests ${tests.failed} ⎯⎯⎯⎯⎯⎯⎯`
  )
    return null;

  const failures: Failure[] = [];
  for (i++; i < body.length;) {
    if (!body[i]) {
      i++;
      continue;
    }
    // Tests that fail with one and the same error share its block.
    const names: string[] = [];
    for (let fail; (fail = /^ FAIL {2}(\S+) > (.*\S)$/.exec(body[i] ?? "")); i++) {
      const more = failedIn.get(fail[1]!);
      if (!more) return null;
      failedIn.set(fail[1]!, more - 1);
      names.push(`${fail[1]} › ${fail[2]}`);
    }
    const from = i;
    if (!names.length || !/^AssertionError: .+$/.test(body[i] ?? "") || body[i + 1] !== "")
      return null;
    i = valuesEnd(body, i + 2);
    if (i < 0 || !/^ ❯ (?:.+ )?\S+:\d+:\d+$/.test(body[++i] ?? "")) return null;
    while (/^(?: ❯ (?:.+ )?\S+:\d+:\d+| {4}[ \d]{3}\|.*)$/.test(body[i] ?? "")) i++;
    const diagnostic = body.slice(from, i).join("\n");
    if (body[i] !== "" || !/^⎯+\[\d+\/\d+\]⎯$/.test(body[i + 1] ?? "")) return null;
    i += 2;
    failures.push(...names.map((name) => ({ name, diagnostic })));
  }
  return failures.length === tests.failed
    ? { tests: tests.total, suites: files.total, failures }
    : null;
}

const JEST_FILES = /^Test Suites: (\d+) failed, (?:(\d+) passed, )?(\d+) total$/;
const JEST_TESTS = /^Tests: {7}(\d+) failed, (?:(\d+) passed, )?(\d+) total$/;
const indentOf = (line: string) => line.length - line.trimStart().length;

/** `jest` with its default reporter, versions 29 and 30, with or without a line for each test. */
export function jestReport(lines: string[]): Report | null {
  const [filesLine, testsLine, snapshots, time, last] = lines.slice(-5);
  const files = counts(filesLine, JEST_FILES);
  const tests = counts(testsLine, JEST_TESTS);
  const kept = /^Snapshots: {3}(?:(\d+) passed, )?(\d+) total$/.exec(snapshots ?? "");
  if (
    !files ||
    !tests ||
    !kept ||
    Number(kept[1] ?? 0) !== Number(kept[2]) ||
    !/^Time: {8}[\d.]+ s(?:, estimated [\d.]+ s)?$/.test(time ?? "") ||
    !/^Ran all test suites(?: matching .+)?\.$/.test(last ?? "")
  )
    return null;
  const start = lines.findIndex((line) => line && !line.startsWith("> "));
  const body = lines.slice(start, -5);
  // After many files Jest prints every failure a second time. Both have to say the same.
  const again = body.indexOf("Summary of all failing tests");
  const first = jestFiles(again < 0 ? body : body.slice(0, again));
  if (!first) return null;
  if (again >= 0) {
    const second = jestFiles(body.slice(again + 1));
    const key = (found: NonNullable<typeof first>) =>
      JSON.stringify(found.failures.map((f) => [f.name, f.diagnostic]).sort());
    if (!second || second.passed.size || key(second) !== key(first)) return null;
  }
  return first.failed.size === files.failed &&
    first.failed.size + first.passed.size === files.total &&
    first.failures.length === tests.failed &&
    (first.listed === null || first.listed === tests.total)
    ? { tests: tests.total, suites: files.total, failures: first.failures }
    : null;
}

function jestFiles(lines: string[]) {
  const passed = new Set<string>(),
    failed = new Set<string>();
  const failures: Failure[] = [];
  /** Tests with a line of their own: all of them, or none (null). */
  let listed: number | null = null;
  for (let i = 0; i < lines.length;) {
    if (!lines[i]) {
      i++;
      continue;
    }
    const file = /^(PASS|FAIL) (\S+)(?: \([\d.]+ s\))?$/.exec(lines[i++]!);
    if (!file || passed.has(file[2]!) || failed.has(file[2]!)) return null;
    (file[1] === "PASS" ? passed : failed).add(file[2]!);
    // One file, or `verbose`: a line for each test, and the names of the groups above them.
    const crosses: string[] = [];
    const groups: string[] = [];
    const isListed = Boolean(lines[i]) && !/^(?:PASS|FAIL| {2}●) /.test(lines[i]!);
    if (passed.size + failed.size === 1) listed = isListed ? 0 : null;
    else if (isListed !== (listed !== null)) return null;
    while (isListed && lines[i]) {
      const line = lines[i++]!;
      const depth = indentOf(line) / 2 - 1;
      if (!Number.isInteger(depth) || depth < 0 || depth > groups.length) return null;
      groups.length = depth;
      const result = /^([✓✕]) (.*?\S)(?: \(\d+ m?s\))?$/.exec(line.trimStart());
      if (!result) {
        // The name of a group: what it holds comes next, further in.
        if (indentOf(lines[i] ?? "") !== indentOf(line) + 2) return null;
        groups.push(line.trim());
        continue;
      }
      if (listed !== null) listed++;
      if (result[1] === "✕") crosses.push([...groups, result[2]!].join(" › "));
    }
    while (lines[i] === "") i++;
    const before = failures.length;
    for (let test; (test = /^ {2}● (.*\S)$/.exec(lines[i] ?? ""));) {
      const from = ++i;
      if (
        lines[i++] !== "" ||
        !/^ {4}expect\(received\)\.\w+\(expected\)(?: \/\/ .+)?$/.test(lines[i++] ?? "") ||
        lines[i++] !== ""
      )
        return null;
      const values = lines.slice(i, i + 3).map((line) => line.replace(/^ {4}/, ""));
      if (!values[0]?.startsWith("Expected: ") || valuesEnd(values, 0) !== 2) return null;
      i += 3;
      const frame = i;
      while (/^ {4}[> ] +(?:\d+ )?\|/.test(lines[i] ?? "")) i++;
      if (i === frame || lines[i++] !== "") return null;
      const stack = i;
      while (/^ {6}at .+$/.test(lines[i] ?? "")) i++;
      if (i === stack) return null;
      failures.push({
        name: `${file[2]} › ${test[1]}`,
        diagnostic: lines.slice(from, i).join("\n"),
      });
      if (i < lines.length && lines[i] !== "") return null;
      while (lines[i] === "") i++;
    }
    const found = failures.slice(before).map((f) => f.name.slice(file[2]!.length + 3));
    if (found.length > 0 !== (file[1] === "FAIL")) return null;
    if (isListed && crosses.sort().join("\n") !== found.sort().join("\n")) return null;
  }
  return { passed, failed, failures, listed };
}
