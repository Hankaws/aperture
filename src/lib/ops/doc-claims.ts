/**
 * Phase 8.7: checks documentation against the repository, offline.
 * docs/phase-8-adoption-demo-positioning.md.
 *
 * For each checked Markdown file it reports:
 * - a relative link that does not lead to a file or folder in the repository;
 * - an `npm run <script>` that package.json does not have;
 * - a `scripts/<name>.ts|mjs|js` path that is not in the repository;
 * - a sentence about selling the paid plans that does not fit `paidPlansForSale`: that they are on
 *   sale while they are not, or that they are not while they are.
 *
 * Everything here is pure: it is given the texts and a way to ask whether a path exists, and it
 * reads and writes nothing itself.
 */

import { paidPlansForSale } from "../billing/plans.ts";

export type DocFile = { path: string; text: string };

export type FindingKind =
  | "broken_link"
  | "unknown_script"
  | "missing_script_path"
  | "live_sales_claim"
  | "closed_sales_claim";

export type DocFinding = {
  kind: FindingKind;
  file: string;
  line: number;
  /** The link, script name, path or sentence that was found. */
  found: string;
  message: string;
};

export type DocClaimsReport = {
  kind: "aperture-doc-claims";
  checked: string[];
  links: number;
  npmScripts: number;
  scriptPaths: number;
  findings: DocFinding[];
  passed: boolean;
};

export type DocClaimsInput = {
  docs: readonly DocFile[];
  /** Script names in the root package.json. */
  scripts: readonly string[];
  /** Whether a repository path (relative to the root, with "/" separators) exists. */
  exists: (repoPath: string) => boolean;
  /** Whether the paid plans are on sale. `paidPlansForSale` when left out. */
  forSale?: boolean;
};

/** The documents a newcomer, evaluator or contributor reads, checked by default. */
export const DEFAULT_DOCS: readonly string[] = [
  "README.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "AGENTS.project.md",
  "docs/phase-8-production-readiness.md",
  "docs/phase-8-recovery-rpo-rto.md",
  "docs/phase-8-incident-support-runbooks.md",
  "docs/phase-8-load-soak.md",
  "docs/phase-8-release-candidate.md",
  "docs/phase-8-release-plan.md",
  "docs/phase-8-adoption-demo-positioning.md",
  "docs/phase-8-product-measures.md",
  "packages/agent-check/README.md",
  "packages/agent-check/action/README.md",
  "packages/agent-check/hooks/README.md",
  "packages/aperture-bot/action/README.md",
];

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

/** Marks fenced code blocks are kept, since commands live there; nothing is removed. */
function normalizePath(from: string, target: string): string | null {
  const parts = from.split("/").slice(0, -1);
  for (const piece of target.split("/")) {
    if (piece === "" || piece === ".") continue;
    if (piece === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(piece);
  }
  return parts.join("/");
}

function decode(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

const LINK = /!?\[[^\]\n]*\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*"|\s+'[^']*')?\s*\)/g;
const REFERENCE = /^ {0,3}\[[^\]\n]+\]:\s*<?([^\s>]+)>?/gm;
const NPM_RUN = /\bnpm run\s+(?:(?:-s|--silent|-d|--dry-run)\s+)*([^\s`"'),;]+)/g;
const SCRIPT_PATH = /(?<![\w/.@-])scripts\/[A-Za-z0-9_./-]+?\.(?:ts|mjs|js)(?![\w])/g;

function isExternal(target: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//");
}

type LinkHit = { target: string; index: number };

function linksIn(text: string): LinkHit[] {
  const hits: LinkHit[] = [];
  for (const m of text.matchAll(LINK)) hits.push({ target: m[1]!, index: m.index });
  for (const m of text.matchAll(REFERENCE)) hits.push({ target: m[1]!, index: m.index });
  return hits.sort((a, b) => a.index - b.index);
}

const SALES_SUBJECT =
  /\b(paid plans?|pro(?: and team)? plans?|team plans?|polar(?:\.sh)?|paid checkout|checkout|subscriptions?|pro and team)\b/i;
const SALES_LIVE =
  /\b(?:is|are)\s+(?:now\s+)?(?:live|on sale|available (?:to buy|for purchase|now)|open for (?:sale|purchase|payment)|selling)\b|\b(?:can|may)\s+(?:now\s+)?(?:be\s+)?(?:bought|purchased|subscribed to)\b|\b(?:buy|purchase|subscribe to|upgrade to)\s+(?:aperture\s+)?(?:pro|team)\b|\bcheckout\s+(?:is\s+)?(?:now\s+)?(?:live|open)\b/i;
const NOT_LIVE =
  /\b(?:not|never|no|isn't|aren't|won't|will|would|until|once|when|before|draft|drafts|unreleased|disabled|inactive|off|closed|coming soon|planned|future)\b|n't\b/i;

/** Sentences of a paragraph, with the line each starts on. */
function sentences(text: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  const lines = text.split("\n");
  let paragraph: string[] = [];
  let start = 1;
  const flush = () => {
    if (paragraph.length === 0) return;
    const joined = paragraph.join(" ");
    for (const piece of joined.split(/(?<=[.!?])\s+(?=[A-Z`*"'(])/)) {
      const trimmed = piece.trim();
      if (trimmed) out.push({ text: trimmed, line: start });
    }
    paragraph = [];
  };
  lines.forEach((line, i) => {
    if (line.trim() === "" || /^\s*\|?\s*-{3,}/.test(line)) {
      flush();
      return;
    }
    if (paragraph.length === 0) start = i + 1;
    // A table row is its own unit.
    if (/^\s*\|/.test(line)) {
      flush();
      paragraph.push(line);
      start = i + 1;
      flush();
      return;
    }
    paragraph.push(line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, "").replace(/^\s*>\s?/, ""));
  });
  flush();
  return out;
}

export function findLiveSalesClaims(doc: DocFile): DocFinding[] {
  const findings: DocFinding[] = [];
  for (const sentence of sentences(doc.text)) {
    const plain = sentence.text.replace(/[`*]/g, "");
    const live = SALES_LIVE.exec(plain);
    if (!live || NOT_LIVE.test(plain)) continue;
    // "Buy Pro" names what is sold itself; the other phrases need a sales subject.
    if (!SALES_SUBJECT.test(plain) && !/^(?:buy|purchase|subscribe to|upgrade to)/i.test(live[0]))
      continue;
    findings.push({
      kind: "live_sales_claim",
      file: doc.path,
      line: sentence.line,
      found: sentence.text.slice(0, 200),
      message:
        "Says paid plans or a paid checkout are live or on sale. They are not: paidPlansForSale is off.",
    });
  }
  return findings;
}

const SALES_CLOSED =
  /\b(?:not|never)\s+(?:yet\s+)?(?:on|for)\s+sale\b|\b(?:not|never)\s+(?:yet\s+)?sold\b|n't\s+(?:yet\s+)?(?:(?:on|for)\s+sale|sold)\b|\bcoming soon\b/i;
/** What holds under a condition, or at another time or place, says nothing of the sale now. */
const CONDITIONAL =
  /\b(?:when|while|if|unless|until|once|before|were|was|with|where|self-hosted|sandbox)\b/i;

/** The other way round: what is on sale is said not to be. */
export function findClosedSalesClaims(doc: DocFile): DocFinding[] {
  return sentences(doc.text)
    .filter(({ text }) => {
      const plain = text.replace(/[`*]/g, "");
      return SALES_CLOSED.test(plain) && SALES_SUBJECT.test(plain) && !CONDITIONAL.test(plain);
    })
    .map(({ text, line }) => ({
      kind: "closed_sales_claim",
      file: doc.path,
      line,
      found: text.slice(0, 200),
      message: "Says the paid plans are not on sale. They are: paidPlansForSale is on.",
    }));
}

export function checkDocClaims(input: DocClaimsInput): DocClaimsReport {
  const scripts = new Set(input.scripts);
  const findings: DocFinding[] = [];
  let links = 0;
  let npmScripts = 0;
  let scriptPaths = 0;

  for (const doc of input.docs) {
    for (const hit of linksIn(doc.text)) {
      const target = hit.target;
      if (isExternal(target) || target.startsWith("#") || target.startsWith("/")) continue;
      const bare = target.split("#")[0]!.split("?")[0]!;
      if (bare === "") continue;
      links += 1;
      const resolved = normalizePath(doc.path, decode(bare));
      if (resolved === null || !input.exists(resolved)) {
        findings.push({
          kind: "broken_link",
          file: doc.path,
          line: lineOf(doc.text, hit.index),
          found: target,
          message:
            resolved === null
              ? "The link leads outside the repository."
              : `The link leads to ${resolved}, which is not in the repository.`,
        });
      }
    }

    for (const m of doc.text.matchAll(NPM_RUN)) {
      const name = m[1]!.replace(/[.:]+$/, "");
      // "npm run <test-script>" names a placeholder, not a script of this repository.
      if (name === "" || name.startsWith("-") || /[<>{}$*]/.test(name)) continue;
      npmScripts += 1;
      if (!scripts.has(name)) {
        findings.push({
          kind: "unknown_script",
          file: doc.path,
          line: lineOf(doc.text, m.index),
          found: name,
          message: `package.json has no script named "${name}".`,
        });
      }
    }

    for (const m of doc.text.matchAll(SCRIPT_PATH)) {
      scriptPaths += 1;
      if (!input.exists(m[0])) {
        findings.push({
          kind: "missing_script_path",
          file: doc.path,
          line: lineOf(doc.text, m.index),
          found: m[0],
          message: `${m[0]} is not in the repository.`,
        });
      }
    }

    const forSale = input.forSale ?? paidPlansForSale;
    findings.push(...(forSale ? findClosedSalesClaims(doc) : findLiveSalesClaims(doc)));
  }

  return {
    kind: "aperture-doc-claims",
    checked: input.docs.map((d) => d.path),
    links,
    npmScripts,
    scriptPaths,
    findings,
    passed: findings.length === 0,
  };
}

export function formatDocClaims(report: DocClaimsReport): string {
  const lines = [
    `Documentation claims check: ${report.checked.length} files, ${report.links} relative links, ${report.npmScripts} npm run commands, ${report.scriptPaths} scripts/ paths.`,
  ];
  for (const f of report.findings) lines.push(`✗ [${f.kind}] ${f.file}:${f.line}: ${f.message}`);
  lines.push(
    report.passed
      ? "Passed: every relative link, npm script and scripts/ path resolves, and what the docs say of the paid plans fits the sale."
      : `Failed: ${report.findings.length} finding${report.findings.length === 1 ? "" : "s"}.`,
  );
  lines.push("Offline: reads the repository only and changes nothing.");
  return lines.join("\n") + "\n";
}
