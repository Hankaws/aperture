import type { DiffNote, ProposedEdit } from "./types";
import { isJsonPath, isScriptPath, jsonIssues, scriptIssues } from "./syntax-check.ts";
import { importersOf, importIssues } from "./module-graph.ts";
import type { ParseCheck } from "./ts-parse.ts";

const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

export function isPreviewPath(path: string): boolean {
  return /\.(html?|css)$/i.test(path);
}

/**
 * Every path a staged edit can be checked against.
 *
 * Wider than `isPreviewPath`, which stays narrow because it decides where a
 * *runtime* error from the preview iframe belongs — those come from the
 * rendered document, not from a module the preview never loaded.
 */
export function isCheckablePath(path: string): boolean {
  return isPreviewPath(path) || isScriptPath(path) || isJsonPath(path);
}

/** What to call the check in a note, so a parse error does not read as markup. */
export function checkLabel(path: string): string {
  if (isPreviewPath(path)) return "Preview check";
  if (isJsonPath(path)) return "JSON check";
  return "Syntax check";
}

/**
 * The tags of a page in order, without its comments and its doctype. Goes through the page once: where
 * a comment or a tag has no end, there is none for those after it either.
 */
function* tagsOf(html: string): Generator<{ name: string; end: boolean; alone: boolean }> {
  const closing = /<\/([a-zA-Z][\w:-]*)\s*>/y;
  const opening = /<([a-zA-Z](?:[\w:-]*\w)?)/y;
  let comments = true;
  for (let at = html.indexOf("<"); at >= 0; at = html.indexOf("<", at)) {
    if (html.startsWith("<!--", at)) {
      const end: number = comments ? html.indexOf("-->", at + 4) : -1;
      comments = end >= 0;
      at = comments ? end + 3 : at + 1;
      continue;
    }
    closing.lastIndex = opening.lastIndex = at;
    const close = closing.exec(html);
    if (close) {
      yield { name: close[1]!.toLowerCase(), end: true, alone: false };
      at = closing.lastIndex;
      continue;
    }
    const open = opening.exec(html);
    if (!open && !/^<!doctype/i.test(html.slice(at, at + 9))) {
      at += 1;
      continue;
    }
    const from = open ? opening.lastIndex : at;
    const end = html.indexOf(">", from);
    if (end < 0) return;
    if (open) {
      const alone = html.slice(from, end).trimEnd().endsWith("/");
      yield { name: open[1]!.toLowerCase(), end: false, alone };
    }
    at = end + 1;
  }
}

export function htmlIssues(html: string): string[] {
  const issues: string[] = [];
  if (!html.trim()) return ["empty HTML"];
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const err = doc.querySelector("parsererror");
      if (err) issues.push((err.textContent ?? "parse error").replace(/\s+/g, " ").slice(0, 160));
    } catch (error) {
      issues.push(error instanceof Error ? error.message.slice(0, 160) : "parse error");
    }
  }
  const stack: string[] = [];
  /** How many of each name are open, so that a closing tag without its opening one is known at once. */
  const open = new Map<string, number>();
  for (const { name, end, alone } of tagsOf(html)) {
    if (!end) {
      if (alone || VOID.has(name)) continue;
      stack.push(name);
      open.set(name, (open.get(name) ?? 0) + 1);
      continue;
    }
    if (!open.get(name)) {
      issues.push(`unexpected </${name}>`);
      continue;
    }
    for (let last = ""; last !== name;) {
      last = stack.pop()!;
      open.set(last, open.get(last)! - 1);
    }
  }
  const leftover = stack.filter((tag) => tag !== "html" && tag !== "head" && tag !== "body");
  if (leftover.length) issues.push(`unclosed <${leftover.slice(-3).join(">, <")}>`);
  return [...new Set(issues)].slice(0, 6);
}

export function cssIssues(css: string): string[] {
  let depth = 0;
  for (const ch of css) {
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    if (depth < 0) return ["unmatched }"];
  }
  if (depth > 0) return [`${depth} unclosed {`];
  return [];
}

/** `parse`: TypeScript's parser, where it is loaded, to overrule a parse error Lezer gets wrong. */
export function issuesForText(path: string, text: string, parse?: ParseCheck): string[] {
  if (/\.html?$/i.test(path)) return htmlIssues(text);
  if (/\.css$/i.test(path)) return cssIssues(text);
  if (isJsonPath(path)) return jsonIssues(text);
  if (isScriptPath(path)) return scriptIssues(path, text, parse);
  return [];
}

export function mergeEdits(
  files: Record<string, string>,
  edits: ProposedEdit[],
): Record<string, string> {
  const next = { ...files };
  for (const edit of edits) {
    if (edit.deleted) delete next[edit.path];
    else next[edit.path] = edit.newText;
  }
  return next;
}

/** A staged edit the live preview can show: a page, its styles, or a script it inlines. */
export function previewShows(path: string): boolean {
  return /\.(html?|css|svg|m?js|cjs)$/i.test(path);
}

/**
 * What the live preview renders. A pending change to a page wins, so the frame
 * shows the change rather than the files already kept. Anything else stays kept.
 */
export function filesForPreview(
  files: Record<string, string>,
  edits: ProposedEdit[],
  seeStaged: boolean,
): { files: Record<string, string>; staged: boolean; canStage: boolean } {
  const touch = edits.filter((edit) => edit.status === "pending" && previewShows(edit.path));
  const canStage = touch.length > 0;
  if (!seeStaged || !canStage) return { files, staged: false, canStage };
  return { files: mergeEdits(files, touch), staged: true, canStage };
}

export function previewIssues(
  files: Record<string, string>,
  edits: ProposedEdit[],
  parse?: ParseCheck,
): Array<{ path: string; issues: string[] }> {
  const snapshot = mergeEdits(files, edits);
  const out: Array<{ path: string; issues: string[] }> = [];
  const paths = new Set(
    edits.filter((e) => !e.deleted && isCheckablePath(e.path)).map((e) => e.path),
  );
  for (const path of paths) {
    const issues = issuesForText(path, snapshot[path] ?? "", parse);
    // Only worth resolving imports once the file itself parses: a broken parse
    // yields a partial import list, and reporting both at once buries the cause.
    if (issues.length === 0 && isScriptPath(path)) issues.push(...importIssues(path, snapshot));
    if (issues.length) out.push({ path, issues });
  }
  return out;
}

/**
 * Why `edit` cannot be applied on its own, or null when it can: applying it
 * alone breaks an import that the rest of the change (`pending`) puts right.
 * A move's halves, a rename across files, a removal with its importers fixed
 * are one change; breakage the rest does not fix is left to the checks.
 */
export function needsTheRest(
  files: Record<string, string>,
  edit: ProposedEdit,
  pending: ProposedEdit[],
): string | null {
  const others = pending.filter((e) => e.id !== edit.id && e.status === "pending");
  if (!others.length) return null;
  const name = edit.path.slice(edit.path.lastIndexOf("/") + 1);
  // One without the other loses the file, or leaves it in both places.
  const halves = (gone: ProposedEdit, arrived: ProposedEdit) =>
    gone.deleted && arrived.movedFrom === gone.path && files[gone.path] !== undefined;
  if (others.some((other) => halves(edit, other) || halves(other, edit)))
    return `${name} is being moved: apply it all together.`;
  // Its own imports need a file the rest of the change writes.
  if (
    previewNotesForEdit(edit, files).length &&
    !previewNotesForEdit(edit, mergeEdits(files, others)).length
  ) {
    return `${name} needs the rest of this change: apply it all together.`;
  }
  // It breaks a file that imports it, and the rest of the change fixes that file.
  const alone = mergeEdits(files, [edit]);
  const edited = new Set(others.map((e) => e.path));
  for (const importer of importersOf(files, alone, [edit.path])) {
    if (!edited.has(importer)) continue;
    const was = new Set(importIssues(importer, files));
    if (importIssues(importer, alone).some((issue) => !was.has(issue))) {
      return `Applying only ${name} breaks ${importer}, which the rest of this change fixes: apply it all together.`;
    }
  }
  return null;
}

export function notesFromPreviewIssues(path: string, issues: string[]): DiffNote[] {
  const label = checkLabel(path);
  return issues.slice(0, 4).map((text, i) => ({
    id: `preview_${i}_${path}`,
    excerpt: "",
    type: "eq" as const,
    text: `${label}: ${text}`,
  }));
}

/** Whether pressing Apply put this note there, and would again. */
export const isPreviewNote = (note: DiffNote): boolean => note.id.startsWith("preview_");

/**
 * Notes that block Apply: only what the staged text itself shows. How the
 * staged page renders is a check result (`checks.ts`), not a gate, and the
 * live preview's errors are the applied page's, never the edit's.
 */
export function previewNotesForEdit(
  edit: ProposedEdit,
  files: Record<string, string>,
  parse?: ParseCheck,
): DiffNote[] {
  if (!isCheckablePath(edit.path)) return [];
  const rows = previewIssues(files, [edit], parse);
  const hit = rows.find((r) => r.path === edit.path) ?? rows[0];
  if (!hit) return [];
  return notesFromPreviewIssues(edit.path, hit.issues);
}
