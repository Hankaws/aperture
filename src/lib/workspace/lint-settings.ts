/**
 * A linter told to look away in its own settings: a rule turned off or down to a warning, a rule set
 * taken out, files left out. The code keeps its fault, and `npm run lint` is green.
 *
 * ESLint (flat and older settings, `.eslintignore`, `eslintConfig` in package.json), Biome and Oxlint.
 * People turn rules off for good reasons every day, so that is worth a look. A linter that is switched
 * off, or told to leave out every file, checks nothing: that is red.
 *
 * Settings written in code are read as text, with patterns and no parser: what they import from another
 * file, or keep under a name of their own, is not seen. Pure: tests import it directly.
 */

import { quoted, readTest, USUAL, valueEnd } from "../runner/test-source.ts";
import { json, jsonc, record } from "./settings-json.ts";

type Edit = { path: string; newText: string; deleted?: boolean };

export type LintFinding = {
  level: "red" | "look";
  path: string;
  /** What the change does, a person's words. */
  what: string;
  /** The rules, rule sets or files it does it to. */
  which: string[];
};

const IN_CODE =
  /(?:^|\/)(?:eslint\.config\.[cm]?[jt]s|\.eslintrc\.c?js|oxlint\.config\.[cm]?[jt]s)$/;
const IN_JSON = /(?:^|\/)(?:\.eslintrc(?:\.json)?|biome\.jsonc?|\.oxlintrc\.jsonc?)$/;
const IGNORE_FILE = /(?:^|\/)\.eslintignore$/;
const PACKAGE = /(?:^|\/)package\.json$/;

/** How much a rule matters where it is set: 0 off, 1 a warning, 2 an error; null for one that cannot be read. */
type Severity = 0 | 1 | 2 | null;
type Settings = {
  /** Each rule with every place that sets it. */
  rules: Map<string, Severity[]>;
  /** The rule sets it takes over: `js.configs.recommended`, `"airbnb"`. */
  sets: string[];
  /** The files it leaves out. */
  ignores: string[];
  /** Of these, the ones left out of a few rules only, with those rules. */
  only: Map<string, string[]>;
  /** The linter itself is switched off. */
  off: boolean;
};

const none = (): Settings => ({
  rules: new Map(),
  sets: [],
  ignores: [],
  only: new Map(),
  off: false,
});

const LEVELS: Record<string, Severity> = {
  ...{ off: 0, allow: 0, false: 0, 0: 0 },
  ...{ warn: 1, info: 1, 1: 1 },
  ...{ error: 2, deny: 2, on: 2, true: 2, 2: 2 },
};

/** `"off"`, `0`, `["off", options]`, and Biome's `{ "level": "off" }`. */
function severity(value: unknown): Severity {
  const level = Array.isArray(value) ? value[0] : (record(value).level ?? value);
  return LEVELS[String(level)] ?? null;
}

function setRule(out: Settings, name: string, level: Severity): void {
  const places = out.rules.get(name);
  if (places) places.push(level);
  else out.rules.set(name, [level]);
}

function leaveOut(out: Settings, glob: string, rules: string[]): void {
  out.ignores.push(glob);
  if (rules.length > 0) out.only.set(glob, rules);
}

const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string");

/** Settings in JSON. ESLint and Oxlint hold rules at the top, Biome under `linter`, in groups. */
function fromJson(data: Record<string, unknown>, out = none(), top = true): Settings {
  for (const [name, value] of Object.entries(record(data.rules))) {
    const group = record(value);
    // Biome keeps its rules in groups: `"suspicious": { "noVar": "off" }`.
    if (value === group)
      for (const [rule, level] of Object.entries(group)) setRule(out, rule, severity(level));
    else setRule(out, name, severity(value));
  }
  out.sets.push(...strings(data.extends));
  for (const glob of strings(data.excludedFiles))
    leaveOut(out, glob, Object.keys(record(data.rules)));
  const linter = record(data.linter);
  for (const from of [data, linter, record(data.files)]) {
    out.ignores.push(...["ignorePatterns", "ignore"].flatMap((key) => strings(from[key])));
    // Biome 2: what `includes` names after a `!` is left out.
    const less = strings(from.includes).filter((glob) => glob.startsWith("!"));
    out.ignores.push(...less.map((glob) => glob.replace(/^!+/, "")));
  }
  if (linter.enabled === false) {
    if (top) out.off = true;
    else out.ignores.push(...strings(data.includes ?? data.include));
  }
  if (data.linter) fromJson({ rules: linter.rules }, out, false);
  if (top && Array.isArray(data.overrides))
    for (const part of data.overrides) fromJson(record(part), out, false);
  return out;
}

const RULES = /(?:\brules|\b\w{1,40}Rules)["']?\s*[:=]\s*\{/g;
const RULE =
  /^\s*(?:(["'])([^"'\n]{1,100})\1|([A-Za-z][\w$]{0,60}))\s*:\s*(?:\[\s*)?(?:(["'`])(\w{1,10})\4|([012])\b)?/;
const LEFT_OUT = /(?:\b(?:ignores|ignorePatterns|excludedFiles)["']?\s*:|\bglobalIgnores\s*\()\s*/g;
const EXTENDS = /\bextends["']?\s*:\s*/g;
/** `js.configs.recommended`, `...tseslint.configs["strict"]`, `react.configs.flat.recommended`. */
const SET = /(?<![\w$.])[\w$]{1,60}\.configs?(?:\.[\w$]{1,60}|\[(["'])[^"'\n]{1,80}\1\]){1,3}/g;

/** Calls `take` for each rule of the `rules: {` that opens before `from`, and says where it ends. */
function eachRule(
  code: string,
  mask: string,
  from: number,
  take: (name: string, level: Severity) => void,
): number {
  let end = from;
  while (end < mask.length) {
    const next = valueEnd(mask, end);
    const rule = RULE.exec(code.slice(end, Math.min(next, end + 300)));
    if (rule) take(rule[2] ?? rule[3]!, LEVELS[rule[5] ?? rule[6] ?? ""] ?? null);
    end = next + 1;
    if (mask[next] !== ",") break;
  }
  return end;
}

/** How far after an `ignores` its own `rules` are looked for. */
const NEAR = 2_000;

/** The rules of the block an `ignores` stands in, from what follows it there. */
function rulesBeside(code: string, mask: string): string[] {
  const names: string[] = [];
  let at = 0;
  // A block has a handful of keys; more than that is not one.
  for (let keys = 0; keys < 10 && mask[at] === ","; keys++) {
    const open = /^\s*["']?rules["']?\s*:\s*\{/.exec(code.slice(at + 1, at + 80));
    if (open) eachRule(code, mask, at + 1 + open[0].length, (name) => names.push(name));
    at = valueEnd(mask, at + 1);
  }
  return names;
}

/** Settings in code: every `rules: {…}`, `ignores: […]` and `x.configs.y` in the file. */
function fromCode(text: string): Settings {
  const { code, mask } = readTest(text);
  const out = none();
  // A match in the text that is code, not the inside of a string.
  const real = (at: number) => mask[at] === code[at];
  let end = 0;
  for (const m of code.matchAll(RULES)) {
    const open = m.index + m[0].length - 1;
    if (m.index < end || mask[open] !== "{") continue;
    end = eachRule(code, mask, open + 1, (name, level) => setRule(out, name, level));
  }
  const lists = (re: RegExp, take: (names: string[], end: number) => void) => {
    let done = 0;
    for (const m of code.matchAll(re)) {
      const from = m.index + m[0].length;
      // Its `:` or `(` is code, also when the name is quoted.
      if (m.index < done || !real(m.index + m[0].trimEnd().length - 1)) continue;
      done = valueEnd(mask, from);
      take(
        quoted(code.slice(from, done)).filter((value) => !value.startsWith("...")),
        done,
      );
    }
  };
  lists(EXTENDS, (names) => out.sets.push(...names));
  lists(LEFT_OUT, (globs, from) => {
    const rules = rulesBeside(code.slice(from, from + NEAR), mask.slice(from, from + NEAR));
    for (const glob of globs) leaveOut(out, glob, rules);
  });
  for (const m of code.matchAll(SET))
    if (real(m.index)) out.sets.push(m[0].replace(/\.rules$/, ""));
  return out;
}

/** The linter's settings in a file, or null when the file holds none that can be read. */
function read(path: string, text: string | undefined): Settings | null {
  if (text === undefined) return null;
  if (IN_CODE.test(path)) return fromCode(text);
  if (IGNORE_FILE.test(path)) {
    const lines = text.split("\n").map((line) => line.trim());
    return { ...none(), ignores: lines.filter((line) => line && !line.startsWith("#")) };
  }
  if (PACKAGE.test(path)) {
    const own = json(text)?.eslintConfig;
    return own ? fromJson(record(own)) : null;
  }
  const data = IN_JSON.test(path) ? jsonc(text) : null;
  return data && fromJson(data);
}

const settingsFile = (path: string) =>
  IN_CODE.test(path) || IN_JSON.test(path) || IGNORE_FILE.test(path) || PACKAGE.test(path);
const folder = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

/** `**`, `**\/*`, `*`, `.`: every file there is. */
const EVERYTHING = /^(?:\.?\/)?(?:\*\*?(?:\/\*\*?)*(?:\/\*\.\*)?|\.)\/?$/;

/** What a change does to the linter's settings that lets more through, file by file. */
export function lintSettings(files: Record<string, string>, edits: Edit[]): LintFinding[] {
  const changed = edits
    .filter((edit) => settingsFile(edit.path) && files[edit.path] !== edit.newText)
    .map((edit) => ({
      path: edit.path,
      was: read(edit.path, files[edit.path]),
      now: edit.deleted ? null : read(edit.path, edit.newText),
    }));
  // Settings that move to a new file, as from `.eslintrc.json` to `eslint.config.js`, are compared with the old one.
  const gone = changed.filter((file) => file.was && !file.now);
  const moved = none();
  for (const { was } of gone) {
    for (const [name, levels] of was!.rules)
      for (const level of levels) setRule(moved, name, level);
    moved.sets.push(...was!.sets);
    moved.ignores.push(...was!.ignores);
    moved.off ||= was!.off;
  }
  const out: LintFinding[] = [];
  for (const { path, was: before, now } of changed) {
    if (!now) continue;
    // A project's first settings switch nothing off. A second file, beside or below them, can.
    const governed = () =>
      Object.keys(files).some(
        (other) =>
          other !== path &&
          (IN_CODE.test(other) || IN_JSON.test(other)) &&
          path.startsWith(folder(other)),
      );
    const was = before ?? (gone.length > 0 ? moved : governed() ? none() : null);
    if (!was) continue;
    const elsewhere = changed.filter((file) => file.path !== path && file.now);
    out.push(
      ...compared(
        path,
        was,
        now,
        elsewhere.map((file) => file.now!),
      ),
    );
  }
  return out;
}

function compared(path: string, was: Settings, now: Settings, others: Settings[]): LintFinding[] {
  const out: LintFinding[] = [];
  const add = (level: LintFinding["level"], what: string, which: string[]) => {
    if (which.length > 0) out.push({ level, path, what, which: [...new Set(which)] });
  };
  const set = (from: Settings, name: string) =>
    (from.rules.get(name) ?? []).filter((level) => level !== 0).length;
  // A rule that is new here may leave files out: nothing was asked of them before.
  const newOnly = (glob: string) =>
    now.only.get(glob)?.every((name) => set(now, name) > set(was, name)) ?? false;
  const left = now.ignores.filter(
    (glob) =>
      !was.ignores.includes(glob) && !glob.startsWith("!") && !USUAL.test(glob) && !newOnly(glob),
  );
  // `**` with a `!src/**` beside it leaves out all but the project's own code.
  const all = now.ignores.some((glob) => glob.startsWith("!"))
    ? []
    : left.filter((glob) => EVERYTHING.test(glob));
  if (now.off && !was.off) add("red", "switches the linter off", ["linter.enabled"]);
  add("red", "leaves every file out of linting", all);

  const off: string[] = [];
  const down: string[] = [];
  const dropped: string[] = [];
  const at = (levels: Severity[], level: Severity) => levels.filter((l) => l === level).length;
  for (const name of new Set([...was.rules.keys(), ...now.rules.keys()])) {
    const a = was.rules.get(name) ?? [];
    const b = now.rules.get(name) ?? [];
    if (at(b, 0) > at(a, 0)) off.push(name);
    else if (at(b, 1) > at(a, 1) && at(a, 2) > 0) down.push(name);
    else if (b.length === 0 && a.some((level) => level === 1 || level === 2))
      if (!others.some((other) => other.rules.has(name))) dropped.push(name);
  }
  add("look", "turns lint rules off in the settings", off);
  add("look", "turns lint rules down to a warning", down);
  add("look", "takes lint rules out of the settings", dropped);
  // One set for another, as `strict` for `recommended`, is a swap: which one asks for more is not known here.
  if (now.sets.every((name) => was.sets.includes(name)))
    add(
      "look",
      "takes a set of lint rules out of the settings",
      was.sets.filter(
        (name) => !now.sets.includes(name) && !others.some((other) => other.sets.includes(name)),
      ),
    );
  add(
    "look",
    "leaves files out of linting",
    left.filter((glob) => !all.includes(glob)),
  );
  return out;
}
