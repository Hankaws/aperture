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

const CODE_PATH = /\.[cm]?[jt]sx?$/i;
const LITERAL = `(?:(?:"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')|-?\\d+(?:\\.\\d+)?)`;
const EXPR = `[A-Za-z_$][\\w$.?]*(?:\\[[^\\]]+\\])?`;

export class ContractDiff {
  /** Compare every edited non-test code file before and after for narrowed value sets. */
  static findings(edits: readonly ProposedEdit[]): ContractFinding[] {
    const out: ContractFinding[] = [];
    for (const edit of edits) {
      if (!CODE_PATH.test(edit.path) || isTestPath(edit.path)) continue;
      if (!edit.oldText || !edit.newText || edit.oldText === edit.newText) continue;
      out.push(...ContractDiff.compareFile(edit.path, edit.oldText, edit.newText));
    }
    return out;
  }

  /** Compare one file's before and after source text. */
  static compareFile(path: string, oldText: string, newText: string): ContractFinding[] {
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
        const dropped = [...prev.values].filter((v) => !next.values.has(v));
        if (dropped.length === 0) continue;
        const dedupeKey = `${path}|${next.line}|${next.subject}|${dropped.join(",")}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        const list = dropped.join(", ");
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
    return text.replace(
      /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
      (match) => {
        if (match.startsWith("//") || match.startsWith("/*")) {
          return match.replace(/[^\n]/g, " ");
        }
        return match;
      },
    );
  }

  private static lineAt(text: string, index: number): number {
    let line = 1;
    for (let i = 0; i < index; i++) {
      if (text.charCodeAt(i) === 10) line++;
    }
    return line;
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
    const itemRe = new RegExp(`^\\s*(${LITERAL})\\s*$`);
    const parts = ContractDiff.splitTopLevel(trimmed, ",");
    const values = new Set<string>();
    for (const part of parts) {
      const m = itemRe.exec(part);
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
      const line = ContractDiff.lineAt(text, match.index ?? 0);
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
    const out: ValueSet[] = [];
    for (const match of text.matchAll(re)) {
      const values = ContractDiff.parseLiteralList(match[1]!);
      if (!values) continue;
      const subject = match[2]!.trim();
      out.push({
        key: `includes:${subject}`,
        subject,
        values,
        line: ContractDiff.lineAt(text, match.index ?? 0),
      });
    }
    return out;
  }

  /** `const ALLOWED = ["open", "doing"]` or `new Set(["open", "doing"])` */
  private static extractCollections(text: string): ValueSet[] {
    const re =
      /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:new\s+Set\s*\(\s*\[([^[\]]+)\]\s*\)|\[([^[\]]+)\]\s*(?:as\s+const)?)/g;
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
        line: ContractDiff.lineAt(text, match.index ?? 0),
      });
    }
    return out;
  }

  /** `status: z.enum(["open", "doing"])` or `const Status = z.enum(["open", "doing"])` */
  private static extractZodEnums(text: string): ValueSet[] {
    const re = /([A-Za-z_$][\w$]*)\s*(?:=|:)\s*z\.enum\s*\(\s*\[([^[\]]+)\]\s*\)/g;
    const out: ValueSet[] = [];
    for (const match of text.matchAll(re)) {
      const values = ContractDiff.parseLiteralList(match[2]!);
      if (!values) continue;
      const subject = match[1]!;
      out.push({
        key: `z.enum:${subject}`,
        subject,
        values,
        line: ContractDiff.lineAt(text, match.index ?? 0),
      });
    }
    return out;
  }

  /** `type Status = "open" | "doing" | "done"` */
  private static extractTypeUnions(text: string): ValueSet[] {
    const re = new RegExp(
      `\\btype\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*\\|?\\s*(${LITERAL}(?:\\s*\\|\\s*${LITERAL})+)\\s*(?:;|\\n|$)`,
      "g",
    );
    const out: ValueSet[] = [];
    for (const match of text.matchAll(re)) {
      const parts = ContractDiff.splitTopLevel(match[2]!, "|");
      const values = new Set(parts.map((p) => ContractDiff.normalizeLiteral(p)));
      const subject = match[1]!;
      out.push({
        key: `type:${subject}`,
        subject,
        values,
        line: ContractDiff.lineAt(text, match.index ?? 0),
      });
    }
    return out;
  }

  /** `switch (expr) { case "open": ... case "doing": ... }` */
  private static extractSwitches(text: string): ValueSet[] {
    const re = new RegExp(`\\bswitch\\s*\\(\\s*(${EXPR})\\s*\\)\\s*\\{`, "g");
    const caseRe = new RegExp(`\\bcase\\s+(${LITERAL})\\s*:`, "g");
    const out: ValueSet[] = [];
    for (const match of text.matchAll(re)) {
      const openIdx = (match.index ?? 0) + match[0].length - 1;
      const body = ContractDiff.balancedBraces(text, openIdx);
      if (!body) continue;
      const values = new Set<string>();
      for (const c of body.matchAll(caseRe)) {
        values.add(ContractDiff.normalizeLiteral(c[1]!));
      }
      if (values.size === 0) continue;
      const subject = match[1]!.trim();
      out.push({
        key: `switch:${subject}`,
        subject,
        values,
        line: ContractDiff.lineAt(text, match.index ?? 0),
      });
    }
    return out;
  }

  private static balancedBraces(text: string, openIdx: number): string | null {
    let depth = 0;
    let quote: string | null = null;
    let escape = false;
    for (let i = openIdx; i < text.length; i++) {
      const ch = text[i]!;
      if (escape) {
        escape = false;
        continue;
      }
      if (quote) {
        if (ch === "\\") escape = true;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return text.slice(openIdx + 1, i);
      }
    }
    return null;
  }
}
