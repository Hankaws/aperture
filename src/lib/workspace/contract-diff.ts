/**
 * Deterministic before-vs-after contract diff for edited code files.
 *
 * Flags when an edit shrinks a set of accepted literal values — inline `||` /
 * `&&` comparison chains, array/Set membership checks, Zod enums, switch case
 * lists, and TypeScript literal unions — so a reviewer sees narrowing changes
 * that still compile and pass tests. Surfaces as a warning ("worth a look"),
 * never a hard failure, since narrowing may be intentional.
 */
import { isTestPath } from "../runner/tampering.ts";
import type { ProposedEdit } from "./types.ts";

export type ContractFinding = {
  path: string;
  /** The expression, identifier, or type whose accepted values shrank. */
  subject: string;
  /** Exact literal values present before the edit and missing after. */
  dropped: string[];
  /** 1-based line number in the new file where the narrowed set appears. */
  line: number;
  /** One-line description for the check row and PR summary. */
  what: string;
};

type ValueSet = {
  key: string;
  subject: string;
  values: Set<string>;
  line: number;
};

type DiffFile = Pick<ProposedEdit, "path" | "oldText" | "newText">;

type Relocation = {
  path: string;
  key: string;
  index: number;
  subject: string;
};

/** What the changed files say about lists: each file is read once, however many lists ask. */
type Moves = {
  /** The lists that a value was newly added to. */
  gained: Map<string, Relocation[]>;
  /** `list(subject)` for each `list.includes(subject)` and `list.has(subject)`. */
  asked: Set<string>;
  /** The names in each file, by its path. */
  names: Map<string, Set<string>>;
  /** How many more times to look for where a value went. */
  looks: number;
};

type RelocationContext = {
  readonly files: readonly DiffFile[];
  moves?: Moves;
};

const CODE_PATH = /\.[cm]?[jt]sx?$/i;
// These patterns run over whole files, whatever is in them. So a repeat in them has an end, and a
// name or a number is read from its first character only: without that, one long line is read again
// from each of its characters.
const LITERAL = String.raw`(?:"(?:\\.|[^"\\\n]){0,200}"|'(?:\\.|[^'\\\n]){0,200}'|(?<![\w$.])-?\d{1,30}(?:\.\d{1,30})?)`;
const EXPR = String.raw`(?<![\w$])[A-Za-z_$][\w$.?]{0,120}(?:\[[^\]]{1,80}\])?`;
/** One item of a list, on its own: read once, so it may be as long as it likes. */
const ITEM = /^\s*("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|-?\d+(?:\.\d+)?)\s*$/;
/** What holds no code: an escaped character, a string, a template. */
const QUOTED = String.raw`\\.|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\`(?:\\.|[^\`\\])*\``;
/** How many of the dropped values a row names. */
const NAMED = 5;
/** After so many switches without an end, a file is not read for more of them. */
const MOST_UNCLOSED = 20;
/** After so many looks for where a value went, the rest of a change counts as dropped. */
const MOST_LOOKS = 200_000;

export class ContractDiff {
  /** Compare every edited non-test code file before and after for narrowed value sets. */
  static findings(edits: readonly ProposedEdit[]): ContractFinding[] {
    const out: ContractFinding[] = [];
    const context: RelocationContext = {
      files: edits.filter(
        (edit) =>
          CODE_PATH.test(edit.path) &&
          !isTestPath(edit.path) &&
          !edit.deleted &&
          !edit.trimmed &&
          Boolean(edit.newText) &&
          edit.oldText !== edit.newText,
      ),
    };
    for (const edit of edits) {
      if (!CODE_PATH.test(edit.path) || isTestPath(edit.path)) continue;
      if (!edit.oldText || !edit.newText || edit.oldText === edit.newText) continue;
      out.push(...ContractDiff.compare(edit.path, edit.oldText, edit.newText, context));
    }
    return out;
  }

  /** Compare one file's before and after source text. */
  static compareFile(path: string, oldText: string, newText: string): ContractFinding[] {
    return ContractDiff.compare(path, oldText, newText, { files: [{ path, oldText, newText }] });
  }

  private static compare(
    path: string,
    oldText: string,
    newText: string,
    context: RelocationContext,
  ): ContractFinding[] {
    const before = ContractDiff.groupByKey(ContractDiff.extract(oldText));
    const after = ContractDiff.groupByKey(ContractDiff.extract(newText));
    const out: ContractFinding[] = [];
    const seen = new Set<string>();

    for (const [key, beforeList] of before) {
      const afterList = after.get(key);
      if (!afterList || beforeList.length !== afterList.length) continue;
      for (let i = 0; i < beforeList.length; i++) {
        const prev = beforeList[i]!;
        const next = afterList[i]!;
        if (prev.values.size < 2 || next.values.size < 1 || next.values.size >= prev.values.size)
          continue;
        // Strict subset: every remaining value existed before, and at least one was dropped.
        const allKept = [...next.values].every((v) => prev.values.has(v));
        if (!allKept) continue;
        let dropped = [...prev.values].filter((v) => !next.values.has(v));
        if (next.key.startsWith("collection:") || next.key.startsWith("includes:")) {
          const moves = (context.moves ??= ContractDiff.moves(context.files));
          const isMoved = (to: Relocation) =>
            !(to.path === path && to.key === key && to.index === i) &&
            ContractDiff.continuesList(path, next, to, moves);
          dropped = dropped.filter((value) => !moves.gained.get(value)?.some(isMoved));
        }
        if (dropped.length === 0) continue;
        const dedupeKey = `${path}|${next.line}|${next.subject}|${dropped.join(",")}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        const more = dropped.length > NAMED ? ` and ${dropped.length - NAMED} more` : "";
        const list = `${dropped.slice(0, NAMED).join(", ")}${more}`;
        out.push({
          path,
          subject: next.subject,
          dropped,
          line: next.line,
          what: `dropped ${list} from accepted values for ${next.subject} at line ${next.line}`,
        });
      }
    }
    return out;
  }

  /** Only values newly added in this change count as moved; pre-existing lists do not. */
  private static moves(files: readonly DiffFile[]): Moves {
    const moves: Moves = {
      gained: new Map(),
      asked: new Set(),
      names: new Map(),
      looks: MOST_LOOKS,
    };
    const lists = (clean: string) =>
      ContractDiff.groupByKey([
        ...ContractDiff.extractIncludes(clean),
        ...ContractDiff.extractCollections(clean),
      ]);
    const asks = new RegExp(
      String.raw`(?<![\w$.])([A-Za-z_$][\w$]*)(?=\s*\.\s*(?:includes|has)\s*\(\s*(${EXPR})\s*\))`,
      "g",
    );
    for (const file of files) {
      const clean = ContractDiff.stripComments(file.newText);
      moves.names.set(file.path, new Set(clean.match(/[A-Za-z_$][\w$]*/g)));
      for (const [, list, subject] of clean.matchAll(asks)) moves.asked.add(`${list}(${subject})`);

      const before = lists(ContractDiff.stripComments(file.oldText ?? ""));
      for (const [key, afterList] of lists(clean)) {
        const beforeList = before.get(key) ?? [];
        const all = new Set(beforeList.flatMap((set) => [...set.values]));
        for (const [index, { subject, values }] of afterList.entries()) {
          const previous = beforeList.length === afterList.length ? beforeList[index]!.values : all;
          const to = { path: file.path, key, index, subject };
          for (const value of values) {
            if (previous.has(value)) continue;
            const gained = moves.gained.get(value);
            if (gained) gained.push(to);
            else moves.gained.set(value, [to]);
          }
        }
      }
    }
    return moves;
  }

  private static continuesList(
    path: string,
    from: ValueSet,
    to: Relocation,
    moves: Moves,
  ): boolean {
    if (moves.looks-- <= 0) return false;
    // Moving an accepted value to a deny list still narrows the original contract.
    const toNamed = to.key.startsWith("collection:");
    const fromNamed = from.key.startsWith("collection:");
    if (
      toNamed &&
      ContractDiff.isNegativeList(to.subject) &&
      !(fromNamed && ContractDiff.isNegativeList(from.subject))
    ) {
      return false;
    }

    if (!fromNamed && !toNamed) {
      if (from.subject !== to.subject) return false;
    } else if (fromNamed !== toNamed) {
      const inline = fromNamed ? to : from;
      const named = fromNamed ? from : to;
      if (!moves.asked.has(`${named.subject}(${inline.subject})`)) return false;
    }

    if (to.path === path) return true;
    if (!toNamed) return false;

    // A move to another file must still be connected to the original list.
    if (moves.names.get(path)?.has(to.subject)) return true;
    if (!fromNamed) return false;
    for (const names of moves.names.values()) {
      moves.looks--;
      if (names.has(from.subject) && names.has(to.subject)) return true;
    }
    return false;
  }

  private static isNegativeList(name: string): boolean {
    const negative: readonly string[] = [
      "blocked",
      "blocklist",
      "blacklist",
      "deny",
      "denied",
      "denylist",
      "forbidden",
      "banned",
      "disallowed",
      "excluded",
      "exclude",
      "removed",
      "deprecated",
      "unsupported",
      "invalid",
      "rejected",
      "disabled",
    ];
    const words = name
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/);
    return words.some((word) => negative.includes(word));
  }

  private static groupByKey(sets: ValueSet[]): Map<string, ValueSet[]> {
    const map = new Map<string, ValueSet[]>();
    for (const item of sets) {
      const list = map.get(item.key);
      if (list) list.push(item);
      else map.set(item.key, [item]);
    }
    return map;
  }

  /** Extract deterministic literal-value sets from JS/TS source text. */
  private static extract(text: string): ValueSet[] {
    const clean = ContractDiff.stripComments(text);
    return [
      ...ContractDiff.extractChains(clean, "||", "==="),
      ...ContractDiff.extractChains(clean, "||", "=="),
      ...ContractDiff.extractChains(clean, "&&", "!=="),
      ...ContractDiff.extractChains(clean, "&&", "!="),
      ...ContractDiff.extractIncludes(clean),
      ...ContractDiff.extractCollections(clean),
      ...ContractDiff.extractZodEnums(clean),
      ...ContractDiff.extractTypeUnions(clean),
      ...ContractDiff.extractSwitches(clean),
    ];
  }

  /** Replace comments with same-length whitespace (preserving newlines and line numbers). */
  private static stripComments(text: string): string {
    const re = new RegExp(String.raw`${QUOTED}|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, "g");
    return text.replace(re, (match) =>
      match.startsWith("//") || match.startsWith("/*") ? match.replace(/[^\n]/g, " ") : match,
    );
  }

  /** The line of a place in the text. Asked from top to bottom, so the text is counted once. */
  private static lineCounter(text: string): (index: number) => number {
    let line = 1;
    let at = 0;
    return (index) => {
      for (; at < index; at++) if (text.charCodeAt(at) === 10) line++;
      return line;
    };
  }

  private static normalizeLiteral(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
      return `"${trimmed.slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"')}"`;
    }
    return trimmed;
  }

  private static parseLiteralList(inside: string): Set<string> | null {
    const trimmed = inside.trim().replace(/,\s*$/, "");
    if (!trimmed) return null;
    const parts = ContractDiff.splitTopLevel(trimmed, ",");
    const values = new Set<string>();
    for (const part of parts) {
      const m = ITEM.exec(part);
      if (!m) return null;
      values.add(ContractDiff.normalizeLiteral(m[1]!));
    }
    return values.size > 0 ? values : null;
  }

  private static splitTopLevel(input: string, sep: string): string[] {
    const out: string[] = [];
    let quote: string | null = null;
    let escape = false;
    let start = 0;
    for (let i = 0; i < input.length; i++) {
      const ch = input[i]!;
      if (escape) {
        escape = false;
        continue;
      }
      if (quote) {
        if (ch === "\\") escape = true;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === sep) {
        out.push(input.slice(start, i));
        start = i + 1;
      }
    }
    out.push(input.slice(start));
    return out;
  }

  /** Inline `a === "x" || a === "y"` or `a !== "x" && a !== "y"` chains. */
  private static extractChains(text: string, joiner: "||" | "&&", op: string): ValueSet[] {
    const escapedJoin = joiner === "||" ? "\\|\\|" : "&&";
    const escapedOp = op.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Avoid matching `==` inside `===` or `!=` inside `!==`.
    const opGuard = op.length === 2 ? `${escapedOp}(?!=)` : escapedOp;
    const clause = `(?:(${EXPR})\\s*${opGuard}\\s*(${LITERAL})|(${LITERAL})\\s*${opGuard}\\s*(${EXPR}))`;
    const chainRe = new RegExp(`${clause}(?:\\s*${escapedJoin}\\s*${clause})*`, "g");
    const clauseRe = new RegExp(clause, "g");
    const lineOf = ContractDiff.lineCounter(text);
    const out: ValueSet[] = [];

    for (const match of text.matchAll(chainRe)) {
      const raw = match[0];
      const bySubject = new Map<string, Set<string>>();
      for (const c of raw.matchAll(clauseRe)) {
        const subject = (c[1] ?? c[4])!.trim();
        const lit = ContractDiff.normalizeLiteral((c[2] ?? c[3])!);
        const set = bySubject.get(subject) ?? new Set<string>();
        set.add(lit);
        bySubject.set(subject, set);
      }
      const line = lineOf(match.index);
      for (const [subject, values] of bySubject) {
        out.push({
          key: `chain:${joiner}:${op}:${subject}`,
          subject,
          values,
          line,
        });
      }
    }
    return out;
  }

  /** `[ "open", "doing" ].includes(expr)` */
  private static extractIncludes(text: string): ValueSet[] {
    const re = new RegExp(`\\[([^\\[\\]]+)\\]\\s*\\.\\s*includes\\s*\\(\\s*(${EXPR})\\s*\\)`, "g");
    const lineOf = ContractDiff.lineCounter(text);
    const out: ValueSet[] = [];
    for (const match of text.matchAll(re)) {
      const values = ContractDiff.parseLiteralList(match[1]!);
      if (!values) continue;
      const subject = match[2]!.trim();
      out.push({
        key: `includes:${subject}`,
        subject,
        values,
        line: lineOf(match.index),
      });
    }
    return out;
  }

  /** `const ALLOWED = ["open", "doing"]` or `new Set(["open", "doing"])` */
  private static extractCollections(text: string): ValueSet[] {
    const re =
      /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]{1,300})?=\s*(?:new\s+Set\s*\(\s*\[([^[\]]+)\]\s*\)|\[([^[\]]+)\]\s*(?:as\s+const)?)/g;
    const lineOf = ContractDiff.lineCounter(text);
    const out: ValueSet[] = [];
    for (const match of text.matchAll(re)) {
      const inside = match[2] ?? match[3];
      if (!inside) continue;
      const values = ContractDiff.parseLiteralList(inside);
      if (!values) continue;
      const subject = match[1]!;
      out.push({
        key: `collection:${subject}`,
        subject,
        values,
        line: lineOf(match.index),
      });
    }
    return out;
  }

  /** `status: z.enum(["open", "doing"])` or `const Status = z.enum(["open", "doing"])` */
  private static extractZodEnums(text: string): ValueSet[] {
    const re = /(?<![\w$])([A-Za-z_$][\w$]*)\s*(?:=|:)\s*z\.enum\s*\(\s*\[([^[\]]+)\]\s*\)/g;
    const lineOf = ContractDiff.lineCounter(text);
    const out: ValueSet[] = [];
    for (const match of text.matchAll(re)) {
      const values = ContractDiff.parseLiteralList(match[2]!);
      if (!values) continue;
      const subject = match[1]!;
      out.push({
        key: `z.enum:${subject}`,
        subject,
        values,
        line: lineOf(match.index),
      });
    }
    return out;
  }

  /** `type Status = "open" | "doing" | "done"` */
  private static extractTypeUnions(text: string): ValueSet[] {
    const re = new RegExp(
      `\\btype\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:\\|\\s*)?(${LITERAL}(?:\\s*\\|\\s*${LITERAL})+)\\s*(?:;|\\n|$)`,
      "g",
    );
    const lineOf = ContractDiff.lineCounter(text);
    const out: ValueSet[] = [];
    for (const match of text.matchAll(re)) {
      const parts = ContractDiff.splitTopLevel(match[2]!, "|");
      const values = new Set(parts.map((p) => ContractDiff.normalizeLiteral(p)));
      const subject = match[1]!;
      out.push({
        key: `type:${subject}`,
        subject,
        values,
        line: lineOf(match.index),
      });
    }
    return out;
  }

  /** `switch (expr) { case "open": ... case "doing": ... }`, each case with the switch it is in. */
  private static extractSwitches(text: string): ValueSet[] {
    const head = String.raw`\bswitch\s*\(\s*(${EXPR})\s*\)\s*\{`;
    const start = new RegExp(head, "g");
    const inside = new RegExp(String.raw`${head}|\bcase\s+(${LITERAL})\s*:|${QUOTED}|[{}]`, "g");
    const all: Array<{ at: number; subject: string; values: Set<string> }> = [];
    let neverClosed = 0;
    while (neverClosed < MOST_UNCLOSED) {
      const first = start.exec(text);
      if (!first) break;
      const found: typeof all = [];
      /** The braces open here: each with the switch it belongs to, if any. */
      const open: Array<(typeof all)[number] | null> = [];
      inside.lastIndex = first.index;
      do {
        const token = inside.exec(text);
        if (!token) break;
        const [what, subject, value] = token;
        if (subject !== undefined) {
          const one = { at: token.index, subject, values: new Set<string>() };
          found.push(one);
          open.push(one);
        } else if (value !== undefined) {
          open.at(-1)?.values.add(ContractDiff.normalizeLiteral(value));
        } else if (what === "{") open.push(null);
        else if (what === "}") open.pop();
      } while (open.length > 0);
      if (open.length > 0) {
        // Its end was not found, perhaps for a brace in a pattern. Go on right behind its head.
        neverClosed++;
        continue;
      }
      all.push(...found);
      start.lastIndex = inside.lastIndex;
    }
    const lineOf = ContractDiff.lineCounter(text);
    return all
      .filter(({ values }) => values.size > 0)
      .map(({ at, subject, values }) => ({
        key: `switch:${subject}`,
        subject,
        values,
        line: lineOf(at),
      }));
  }
}
