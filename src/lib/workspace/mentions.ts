import { LOOSE, matchRank } from "../match-rank.ts";

export type MentionKind = "file" | "folder" | "source";

export type MentionItem = {
  path: string;
  kind: MentionKind;
  description?: string;
};

export const CONTEXT_SOURCES: MentionItem[] = [
  { path: "codebase", kind: "source", description: "Search the indexed repo" },
  { path: "repo-map", kind: "source", description: "Workspace file tree" },
];

export function isContextSource(path: string): boolean {
  return CONTEXT_SOURCES.some((item) => item.path === path);
}

export function mentionItems(files: Record<string, string> | readonly string[]): MentionItem[] {
  const paths = Array.isArray(files) ? files : Object.keys(files);
  const folders = new Set<string>();
  const items: MentionItem[] = [...CONTEXT_SOURCES];
  for (const path of paths) {
    items.push({ path, kind: "file", description: "File" });
    const parts = path.split("/");
    let acc = "";
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? `${acc}/${parts[i]}` : parts[i]!;
      folders.add(acc);
    }
  }
  for (const path of folders) items.push({ path, kind: "folder", description: "Folder" });
  items.sort((a, b) => {
    if (a.kind === "source" && b.kind !== "source") return -1;
    if (a.kind !== "source" && b.kind === "source") return 1;
    if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
    return a.path.localeCompare(b.path);
  });
  return items;
}

/** A path behind an @ is not looked for past the line, the next @, or this many characters. */
const LONGEST = 400;
const NEXT = /\n|(?<=[\s@])@/;
/** The name goes on: `@a.tsx` does not mean `a.ts`. `@a.ts.` at the end of a sentence does. */
const GOES_ON = /^(?:[\w$]|[-.](?=[\w$])|\/(?=[^\s.,;:!?)\]}"'`]|\.\w))/;

/**
 * The files, folders and sources a text names with @, in its order. A path is taken as it is, with
 * any brackets, dollar signs, spaces and letters it holds: the longest one that stands behind the @.
 */
export function parseMentions(text: string, files: Record<string, string>): string[] {
  const known = new Set(mentionItems(files).map((item) => item.path));
  const found = new Set<string>();
  for (let at = text.indexOf("@") + 1; at > 0; at = text.indexOf("@", at) + 1) {
    const behind = text.slice(at, at + LONGEST).split(NEXT, 1)[0]!;
    for (let end = behind.length; end > 0; end -= 1) {
      const path = behind.slice(0, end);
      if (!known.has(path) || GOES_ON.test(text.slice(at + end, at + end + 3))) continue;
      found.add(path);
      break;
    }
  }
  return [...found];
}

export function expandMentions(
  paths: string[],
  files: Record<string, string>,
  cap = 8,
): Array<{ path: string; content: string }> {
  const out: Array<{ path: string; content: string }> = [];
  const seen = new Set<string>();
  for (const path of paths) {
    if (isContextSource(path)) continue;
    if (files[path] !== undefined) {
      if (seen.has(path)) continue;
      seen.add(path);
      out.push({ path, content: files[path]!.slice(0, 4000) });
    } else {
      const prefix = path.endsWith("/") ? path : `${path}/`;
      for (const filePath of Object.keys(files)) {
        if (filePath === path || filePath.startsWith(prefix)) {
          if (seen.has(filePath)) continue;
          seen.add(filePath);
          out.push({ path: filePath, content: files[filePath]!.slice(0, 2400) });
          if (out.length >= cap) return out;
        }
      }
    }
    if (out.length >= cap) break;
  }
  return out;
}

export function activeMention(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const left = text.slice(0, caret);
  const at = left.lastIndexOf("@");
  if (at < 0) return null;
  const between = left.slice(at + 1);
  if (between.includes(" ") || between.includes("\n") || between.includes("\t")) return null;
  return { start: at, query: between };
}

/** What the @ menu offers for the letters typed so far, best first. */
export function filterMentions(items: MentionItem[], query: string, limit = 10): MentionItem[] {
  const found: Array<{ item: MentionItem; source: number; rank: number }> = [];
  for (const item of items) {
    const source = item.kind === "source" ? 0 : 1;
    let rank = matchRank(query, item.path);
    // A source is also found by what it does: `@search` finds @codebase.
    if (rank === null && source === 0) {
      const does = matchRank(query, item.description ?? "");
      if (does !== null && does < LOOSE) rank = LOOSE;
    }
    if (rank !== null) found.push({ item, source, rank });
  }
  found.sort(
    (a, b) => a.rank - b.rank || a.source - b.source || a.item.path.length - b.item.path.length,
  );
  return found.slice(0, limit).map(({ item }) => item);
}

export function mentionQuery(instruction: string): string {
  return instruction
    .replace(/@[A-Za-z0-9_./-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
