/**
 * A /check result as a picture to save or paste: what it says, laid out for a 1200×630 card. Link
 * previews cannot carry it (the host gives every page the site's one image), so the picture is
 * made in the page. Pure, so what the card says is tested without a canvas.
 */
// Relative imports, so this runs under node's test runner as it is.
import type { CheckRow, CheckStatus } from "../workspace/checks.ts";
import type { MapStatus, MappedFolder } from "./change-map.ts";
import { verdictSentence, type Verdict } from "./check-summary.ts";
import type { Since } from "./recent-checks.ts";

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;
/** Rows drawn; more are counted in a line under them. */
export const CARD_ROWS = 6;
/** File squares drawn in the strip; more are counted in its note. */
export const CARD_FILES = 48;

export type CardInput = {
  pull: {
    owner: string;
    repo: string;
    number: number;
    title: string;
    author: string;
    agent: string | null;
  };
  rows: readonly CheckRow[];
  verdict: Verdict;
  map?: readonly MappedFolder[];
  /** The result's own link, to read it in full. */
  url: string;
  /** How it moved since this browser last checked it, when it did. */
  since?: Since | null;
};

export type Card = {
  /** "owner/repo #12". */
  where: string;
  title: string;
  /** "by alice, written by Devin". */
  by: string;
  verdict: Verdict;
  headline: string;
  detail: string;
  rows: { status: CheckStatus; label: string; detail: string }[];
  /** "and 2 more checks", when some are not drawn. */
  moreRows: string;
  /** One square per changed file, red first: what the change picture shows, as colour only. */
  files: MapStatus[];
  /** "13 files changed: 2 red, 1 to look at". Empty with no map. */
  filesNote: string;
  /** "Was 2 red yesterday, now nothing red": only when it moved, as the shared picture's reader sees it. */
  since: { tone: Exclude<Since["tone"], "same">; text: string } | null;
  /** The link without its scheme, as it is read off a picture. */
  url: string;
  /** What the saved file is called. */
  fileName: string;
  /** What goes with the picture when it is shared: where, the verdict, and the link. */
  shareText: string;
};

const ORDER: Record<MapStatus, number> = { fail: 0, warn: 1, pass: 2 };

export function resultCard(input: CardInput): Card {
  const { pull, rows } = input;
  const sentence = verdictSentence([...rows]);
  const files = (input.map ?? []).flatMap((folder) => folder.files.map((file) => file.status));
  files.sort((a, b) => ORDER[a] - ORDER[b]);
  const red = files.filter((status) => status === "fail").length;
  const look = files.filter((status) => status === "warn").length;
  const flagged = [red > 0 && `${red} red`, look > 0 && `${look} to look at`]
    .filter(Boolean)
    .join(", ");
  const filesNote = files.length
    ? `${files.length} ${files.length === 1 ? "file" : "files"} changed${flagged ? `: ${flagged}` : ""}${files.length > CARD_FILES ? ` (first ${CARD_FILES} drawn)` : ""}`
    : "";
  const hidden = rows.length - CARD_ROWS;
  const slug = `${pull.owner}-${pull.repo}-${pull.number}`.replace(/[^\w.-]+/g, "-");
  // "Same as yesterday" is the checker's own context; a picture says so only when it moved.
  const moved = input.since && input.since.tone !== "same" ? input.since : null;
  return {
    where: `${pull.owner}/${pull.repo} #${pull.number}`,
    title: pull.title.trim() || "Untitled pull request",
    by: `by ${pull.author || "someone"}${pull.agent ? `, written by ${pull.agent}` : ""}`,
    verdict: input.verdict,
    headline: sentence.headline,
    detail: sentence.detail,
    rows: rows
      .slice(0, CARD_ROWS)
      .map((row) => ({ status: row.status, label: row.label, detail: oneLine(row.detail) })),
    moreRows: hidden > 0 ? `and ${hidden} more ${hidden === 1 ? "check" : "checks"}` : "",
    files: files.slice(0, CARD_FILES),
    filesNote,
    since: moved && { tone: moved.tone as Exclude<Since["tone"], "same">, text: moved.shared },
    url: input.url.replace(/^https?:\/\//, ""),
    fileName: `aperture-check-${slug}.png`,
    shareText: `${pull.owner}/${pull.repo}#${pull.number}: ${sentence.headline}.${moved ? ` ${moved.shared}` : ""} ${input.url}`,
  };
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * `text` in lines no wider than `width` as `measure` reads them, at most `max`; the last ends in
 * "…" when the text goes on. A word wider than a line is cut, so nothing spills off the card.
 */
export function wrapText(
  text: string,
  width: number,
  measure: (s: string) => number,
  max: number,
): string[] {
  const lines: string[] = [];
  let line = "";
  const words = oneLine(text).split(" ").filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const tried = line ? `${line} ${word}` : word;
    if (measure(tried) <= width) {
      line = tried;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    if (lines.length === max) {
      line = "";
      return withEllipsis(lines, width, measure);
    }
  }
  if (line) lines.push(line);
  if (lines.length > max) return withEllipsis(lines.slice(0, max), width, measure);
  return lines.map((l) => (measure(l) <= width ? l : cut(l, width, measure)));
}

function withEllipsis(lines: string[], width: number, measure: (s: string) => number): string[] {
  const last = lines.length - 1;
  lines[last] = cut(`${lines[last]}…`, width, measure, true);
  return lines.map((l, i) => (i === last || measure(l) <= width ? l : cut(l, width, measure)));
}

/** The longest start of `text` that fits, ending in "…". */
function cut(text: string, width: number, measure: (s: string) => number, ended = false): string {
  if (measure(text) <= width) return text;
  let body = ended ? text.slice(0, -1) : text;
  while (body && measure(`${body}…`) > width) body = body.slice(0, -1);
  return `${body.trimEnd()}…`;
}
