/**
 * Maintainer mode: opt-in reviews for open-source projects that get a lot of
 * agent pull requests. Possible duplicates, a missing AI disclosure when the
 * project asks for one, code changed with no test touched, and a diff over
 * the size the project sets. Every finding is amber (worth a look) and never
 * red, so it cannot block a merge on its own. Off unless the Action is run
 * with `mode: maintainer` or `.aperture/checks.json` enables it; each review
 * can be turned off or set there. Pure: the Action and `/check` fetch, this
 * judges, and tests use fixtures.
 */
import type { CheckRow } from "./checks.ts";
import { agentOf } from "../bot/scorecard.ts";

export const DEFAULT_MAX_FILES = 40;
export const DEFAULT_MAX_LINES = 800;
/** Other open pull requests compared for a possible duplicate. */
export const NEIGHBOR_LIMIT = 30;

/** Paths that often hold an AI disclosure rule or a pull request template. */
export const POLICY_PATHS = [
  "CONTRIBUTING.md",
  "CONTRIBUTING",
  ".github/CONTRIBUTING.md",
  "docs/CONTRIBUTING.md",
  "AI_POLICY.md",
  ".github/AI_POLICY.md",
  "PULL_REQUEST_TEMPLATE.md",
  ".github/PULL_REQUEST_TEMPLATE.md",
  ".github/pull_request_template.md",
  "docs/pull_request_template.md",
] as const;

const LOCKFILE =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|Pipfile\.lock|uv\.lock|Gemfile\.lock|composer\.lock|go\.sum)$/i;
const SOURCE = /\.(?:[cm]?[jt]sx?|vue|svelte|py|go|rs|java|kt|rb|php|cs|swift|c|cc|cpp|h|hpp)$/i;
const STOP = new Set([
  "a",
  "an",
  "the",
  "to",
  "for",
  "of",
  "in",
  "on",
  "and",
  "or",
  "with",
  "from",
  "by",
  "is",
  "it",
  "this",
  "that",
  "add",
  "added",
  "update",
  "updated",
  "fix",
  "fixed",
  "fixes",
  "chore",
  "docs",
  "refactor",
  "feat",
  "feature",
  "pr",
  "pull",
  "request",
  "wip",
]);

export type MaintainerConfig = {
  enabled: boolean;
  duplicate: boolean;
  disclosure: boolean;
  noTests: boolean;
  oversized: boolean;
  maxFiles: number;
  maxLines: number;
};

export type ChangedFile = {
  path: string;
  /** Lines added; 0 when unknown (a binary, or not counted). */
  added: number;
  /** Lines removed. */
  removed: number;
};

export type NeighborPull = {
  number: number;
  title: string;
  /** Empty when only the title was listed (no file list from here). */
  files: string[];
  body?: string;
};

export type MaintainerPull = {
  number: number;
  title: string;
  body: string;
  author: string;
  authorType?: string;
  /** Already known, so `agentOf` is not run again. */
  agent?: string | null;
};

export type MaintainerInput = {
  config: MaintainerConfig;
  files: ChangedFile[];
  pull?: MaintainerPull;
  neighbors?: NeighborPull[];
  /** Other open pull requests were asked for and could not be listed. */
  neighborsUnavailable?: boolean;
  /** Contributing guides and pull request templates, by path. */
  policies: Record<string, string>;
};

const off = (): MaintainerConfig => ({
  enabled: false,
  duplicate: false,
  disclosure: false,
  noTests: false,
  oversized: false,
  maxFiles: DEFAULT_MAX_FILES,
  maxLines: DEFAULT_MAX_LINES,
});

function positiveInt(value: unknown, fallback: number, cap: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(Math.floor(value), cap)
    : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  if (value === false) return false;
  if (value === true) return true;
  return fallback;
}

/**
 * The maintainer settings in `.aperture/checks.json`, combined with the
 * Action's `mode` input. A broken file is treated as having no settings,
 * so a typo cannot turn the reviews on by accident. `mode: maintainer`
 * turns them all on; the file can still turn one off or set the size.
 */
export function parseMaintainerConfig(
  raw: string | undefined,
  mode: "default" | "maintainer" = "default",
): MaintainerConfig {
  let specified: unknown;
  if (raw !== undefined && raw.trim()) {
    try {
      specified = (JSON.parse(raw) as { maintainer?: unknown }).maintainer;
    } catch {
      specified = undefined;
    }
  }
  const fromFile = specified === true || (specified !== null && typeof specified === "object");
  if (mode !== "maintainer" && !fromFile) return off();
  const item: Record<string, unknown> =
    specified !== null && typeof specified === "object"
      ? (specified as Record<string, unknown>)
      : {};
  let oversized = flag(item.oversized, true);
  let maxFiles = DEFAULT_MAX_FILES;
  let maxLines = DEFAULT_MAX_LINES;
  if (item.oversized !== null && typeof item.oversized === "object") {
    oversized = true;
    const size = item.oversized as Record<string, unknown>;
    maxFiles = positiveInt(size.files, DEFAULT_MAX_FILES, 10_000);
    maxLines = positiveInt(size.lines, DEFAULT_MAX_LINES, 1_000_000);
  }
  return {
    enabled: true,
    duplicate: flag(item.duplicate, true),
    disclosure: flag(item.disclosure, true),
    noTests: flag(item.noTests ?? item["no-tests"], true),
    oversized,
    maxFiles,
    maxLines,
  };
}

export function isLockfile(path: string): boolean {
  return LOCKFILE.test(path);
}

/** A source file the "tests touched" review counts, not a test or a doc. */
export function isSourcePath(path: string): boolean {
  if (isTestPath(path) || isLockfile(path)) return false;
  const normalised = path.replaceAll("\\", "/");
  if (/(^|\/)(?:docs?|examples?|changelog)(\/|$)/i.test(normalised)) return false;
  if (/(^|\/)\.github\//.test(normalised)) return false;
  if (/\.(?:md|mdx|txt|rst)$/i.test(normalised)) return false;
  if (/(?:^|\/)[^/]*\.config\.[^./]+$/i.test(normalised)) return false;
  return SOURCE.test(normalised);
}

export function isTestPath(path: string): boolean {
  const normalised = path.replaceAll("\\", "/");
  if (/(^|\/)(?:__)?tests?(?:__)?(\/|$)/i.test(normalised)) return true;
  if (/(^|\/)spec\//i.test(normalised)) return true;
  if (/(^|\/)e2e\//i.test(normalised)) return true;
  if (/\.(?:test|spec|tests)\.[^./]+$/i.test(normalised)) return true;
  if (/_test\.[^./]+$/i.test(normalised)) return true;
  if (/\.snap$/i.test(normalised)) return true;
  return false;
}

/** Added and removed lines in a unified-diff hunk list (GitHub's `.diff`). */
export function linesOfHunks(hunks: Array<{ lines: string[] }>): {
  added: number;
  removed: number;
} {
  let added = 0;
  let removed = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith("+")) added += 1;
      else if (line.startsWith("-")) removed += 1;
    }
  }
  return { added, removed };
}

/** Issue or pull request numbers named the way GitHub links them: its names have 39 and 100 characters at most. */
export function linkedIssues(text: string): number[] {
  const found = new Set<number>();
  const take = (raw: string | undefined) => {
    const n = Number(raw);
    if (Number.isSafeInteger(n) && n > 0) found.add(n);
  };
  for (const match of text.matchAll(/(?:^|[^\w./])(?:[\w.-]{1,39}\/[\w.-]{1,100})?#(\d+)\b/g))
    take(match[1]);
  for (const match of text.matchAll(/github\.com\/[^/\s]+\/[^/\s]+\/(?:issues|pull)\/(\d+)\b/gi))
    take(match[1]);
  return [...found].sort((a, b) => a - b);
}

function tokensOf(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(/\s+/)
      .filter((word) => word.length >= 2 && !STOP.has(word)),
  );
}

/** Whether two titles look like they are about the same change. */
export function titlesAlike(a: string, b: string): boolean {
  const left = tokensOf(a);
  const right = tokensOf(b);
  if (left.size === 0 || right.size === 0) return false;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  const union = left.size + right.size - shared;
  const jaccard = union === 0 ? 0 : shared / union;
  const coverage = shared / Math.min(left.size, right.size);
  if (shared >= 2 && (jaccard >= 0.5 || coverage >= 0.7)) return true;
  if (left.size === right.size && left.size >= 3 && shared === left.size) return true;
  return false;
}

export function filesOverlap(a: string[], b: string[]): { shared: string[]; ratio: number } {
  const left = new Set(a.filter((path) => !isLockfile(path)));
  const right = new Set(b.filter((path) => !isLockfile(path)));
  const shared = [...left].filter((path) => right.has(path)).sort();
  const smaller = Math.min(left.size, right.size);
  return { shared, ratio: smaller === 0 ? 0 : shared.length / smaller };
}

/** Largely the same files: the smaller side is at least half shared, or both are the same single file. */
export function sameFiles(a: string[], b: string[]): boolean {
  if (a.length === 0 || b.length === 0) return false;
  const { shared, ratio } = filesOverlap(a, b);
  if (shared.length === 0) return false;
  if (
    shared.length === 1 &&
    Math.min(a.filter((p) => !isLockfile(p)).length, b.filter((p) => !isLockfile(p)).length) === 1
  )
    return true;
  return shared.length >= 2 && ratio >= 0.5;
}

/** Whether contributing docs or a pull request template ask for AI disclosure. */
export function asksForDisclosure(text: string): boolean {
  const compact = text.replace(/\s+/g, " ");
  if (/\bAI(?:[- ]generated)? usage\b.{0,120}\bmust be disclosed\b/i.test(compact)) return true;
  if (/\bmust be disclosed\b.{0,120}\bAI\b/i.test(compact)) return true;
  if (
    /\b(disclose|disclosing|disclosure)\b[\s\S]{0,120}\b(AI|LLM|Copilot|Claude|ChatGPT|agent)\b/i.test(
      text,
    )
  )
    return true;
  if (
    /\b(AI|LLM|Copilot|Claude|ChatGPT)\b[\s\S]{0,120}\b(disclose|disclosing|disclosure)\b/i.test(
      text,
    )
  )
    return true;
  if (/\bAI[- ]?(generated|assisted|usage)\b.{0,120}\b(required|must|disclose)/i.test(compact))
    return true;
  return false;
}

/** A statement in the pull request that AI was used, or a checked disclosure box. */
export function hasDisclosure(text: string): boolean {
  if (/Generated with \[Claude Code\]/.test(text)) return true;
  if (/\bcursor\.com\/agents?\b|\bCursor (?:background )?agent\b/i.test(text)) return true;
  if (/\bCo-authored-by:\s*(Copilot|ChatGPT|Claude|Cursor|Codex|Devin|Jules)\b/i.test(text))
    return true;
  if (/\b(?:AI|LLM) disclosure\b/i.test(text)) return true;
  if (
    /\b(?:assisted|generated|written)\s+by\s+(?:an?\s+)?(?:AI|LLM|Copilot|Claude|ChatGPT|Cursor|Codex)\b/i.test(
      text,
    )
  )
    return true;
  if (/\bI (?:used|used an?) (?:AI|LLM|Copilot|Claude|ChatGPT|Cursor)\b/i.test(text)) return true;
  if (/-\s\[[xX]\][^\n]{0,200}\b(AI|LLM|Copilot|Claude|ChatGPT|Cursor)\b/i.test(text)) return true;
  return false;
}

export type DuplicateHit = {
  number: number;
  /** "same files", "similar title", "same issue #N", or a combination. */
  why: string;
  shared: string[];
};

export function duplicateHits(
  pull: MaintainerPull,
  files: string[],
  neighbors: NeighborPull[],
): DuplicateHit[] {
  const ours = linkedIssues(`${pull.title}\n${pull.body}`);
  const hits: DuplicateHit[] = [];
  for (const other of neighbors) {
    if (other.number === pull.number) continue;
    const reasons: string[] = [];
    const { shared } = filesOverlap(files, other.files);
    if (sameFiles(files, other.files)) reasons.push("same files");
    if (titlesAlike(pull.title, other.title)) reasons.push("similar title");
    const theirs = linkedIssues(`${other.title}\n${other.body ?? ""}`);
    const issue = ours.find((n) => theirs.includes(n) && n !== pull.number && n !== other.number);
    if (issue !== undefined) reasons.push(`same issue #${issue}`);
    if (reasons.length === 0) continue;
    hits.push({ number: other.number, why: reasons.join(", "), shared });
  }
  return hits.sort((a, b) => a.number - b.number);
}

function listed(paths: string[], max: number): string {
  const shown = paths
    .slice(0, max)
    .map((path) => `\`${path}\``)
    .join(", ");
  return `${shown}${paths.length > max ? `, and ${paths.length - max} more` : ""}`;
}

function counted(files: ChangedFile[]): { files: number; lines: number } {
  const counted = files.filter((file) => !isLockfile(file.path));
  return {
    files: counted.length,
    lines: counted.reduce((n, file) => n + file.added + file.removed, 0),
  };
}

function agentName(pull: MaintainerPull): string | null {
  if (pull.agent !== undefined) return pull.agent;
  return agentOf({ author: pull.author, authorType: pull.authorType, body: pull.body });
}

/**
 * The one Maintainer row, or none when the mode is off. Findings are always
 * `warn`; a check that could not run is named in the detail and does not
 * turn the row red.
 */
export function maintainerRow(input: MaintainerInput): CheckRow | null {
  const { config } = input;
  if (!config.enabled) return null;
  if (!config.duplicate && !config.disclosure && !config.noTests && !config.oversized) return null;

  const notes: string[] = [];
  const evidence: string[] = [];
  const paths = input.files.map((file) => file.path);

  if (config.duplicate) {
    if (!input.pull || input.neighborsUnavailable) {
      // Named on the pass row; a missing list is not itself a finding.
    } else {
      const hits = duplicateHits(input.pull, paths, input.neighbors ?? []);
      if (hits.length > 0) {
        const names = hits.map((hit) => `#${hit.number} (${hit.why})`);
        notes.push(
          `possible duplicate of ${names.slice(0, 3).join(" and ")}${hits.length > 3 ? `, and ${hits.length - 3} more` : ""}`,
        );
        evidence.push("Possible duplicates:");
        for (const hit of hits.slice(0, 10)) {
          const files = hit.shared.length > 0 ? `; shared ${listed(hit.shared, 6)}` : "";
          evidence.push(`#${hit.number}: ${hit.why}${files}`);
        }
      }
    }
  }

  if (config.disclosure) {
    const policies = Object.entries(input.policies).filter(([, text]) => asksForDisclosure(text));
    if (policies.length === 0) {
      // The project does not ask, so there is nothing to look at.
    } else if (!input.pull) {
      // Named on the pass row.
    } else {
      const text = `${input.pull.title}\n${input.pull.body}`;
      const agent = agentName(input.pull);
      if (!hasDisclosure(text)) {
        // A known agent with no disclosure, or a disclosure checkbox left
        // unchecked. A person with no checkbox and no agent label is not
        // flagged: they may not have used AI.
        const unchecked =
          /-\s\[\s\][^\n]{0,200}\b(AI|LLM|Copilot|Claude|ChatGPT|Cursor|disclos)/i.test(text);
        if (agent || unchecked) {
          const who = agent ? `${agent} left no AI disclosure` : "AI disclosure is unchecked";
          const where = policies[0]![0];
          notes.push(`${who}, which ${where} asks for`);
          evidence.push(
            `Missing AI disclosure, required by ${policies.map(([path]) => path).join(", ")}.`,
          );
        }
      }
    }
  }

  if (config.noTests) {
    const code = paths.filter(isSourcePath);
    const tests = paths.filter(isTestPath);
    if (code.length > 0 && tests.length === 0) {
      notes.push("code changed with no test touched");
      evidence.push(`Code changed, no test touched: ${listed(code, 8)}.`);
    }
  }

  if (config.oversized) {
    const size = counted(input.files);
    const overFiles = size.files > config.maxFiles;
    const overLines = size.lines > config.maxLines;
    if (overFiles || overLines) {
      const parts: string[] = [];
      if (overFiles) parts.push(`${size.files} files, over the ${config.maxFiles} the project set`);
      if (overLines) parts.push(`${size.lines} lines, over the ${config.maxLines} the project set`);
      notes.push(parts.join(" and "));
      evidence.push(
        `Diff size: ${size.files} files and ${size.lines} lines (lockfiles not counted). The project's limits are ${config.maxFiles} files and ${config.maxLines} lines.`,
      );
    }
  }

  if (notes.length === 0) {
    const ok: string[] = [];
    if (config.duplicate) {
      if (input.neighborsUnavailable) ok.push("other open pull requests could not be listed");
      else if (!input.pull) ok.push("possible duplicates were not compared");
      else {
        const n = (input.neighbors ?? []).filter((p) => p.number !== input.pull!.number).length;
        ok.push(
          n > 0
            ? `no likely duplicate among ${n} other open pull request${n === 1 ? "" : "s"}`
            : "no other open pull requests to compare",
        );
      }
    }
    if (config.disclosure) {
      const policies = Object.entries(input.policies).filter(([, text]) => asksForDisclosure(text));
      if (policies.length === 0) ok.push("the repository does not ask for AI disclosure");
      else if (input.pull && hasDisclosure(`${input.pull.title}\n${input.pull.body}`))
        ok.push("AI disclosure is present");
      else ok.push("no missing AI disclosure");
    }
    if (config.noTests) {
      const code = paths.filter(isSourcePath);
      const tests = paths.filter(isTestPath);
      if (code.length === 0) ok.push("no source files in this change");
      else if (tests.length > 0) ok.push("tests were touched");
    }
    if (config.oversized) {
      const size = counted(input.files);
      ok.push(
        `the diff (${size.files} file${size.files === 1 ? "" : "s"}, ${size.lines} lines) is within the ${config.maxFiles} files / ${config.maxLines} lines the project set`,
      );
    }
    return {
      id: "maintainer",
      label: "Maintainer",
      status: "pass",
      detail: `Nothing to look at: ${ok.join("; ")}.`,
    };
  }

  const detail = notes.map((note) => note.charAt(0).toUpperCase() + note.slice(1)).join(". ") + ".";
  return {
    id: "maintainer",
    label: "Maintainer",
    status: "warn",
    detail,
    evidence: evidence.length > 0 ? evidence.join("\n") : undefined,
  };
}

/** Whether `.aperture/checks.json` is only missing a "checks" list because it sets maintainer mode. */
export function isMaintainerOnlyConfig(data: unknown): boolean {
  return (
    data !== null &&
    typeof data === "object" &&
    !Array.isArray(data) &&
    "maintainer" in (data as object) &&
    (data as { checks?: unknown }).checks === undefined
  );
}
