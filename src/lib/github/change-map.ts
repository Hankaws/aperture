/**
 * What a pull request changed, as a picture: its files by folder, each marked by the checks that
 * named it (red, or worth a look) and by how much it changed. Greptile's summaries draw the change;
 * this is the same idea kept to what the checks know.
 */
// Relative imports, so Agent Check's bundle can take this file as it is.
import type { CheckRow } from "../workspace/checks.ts";
import type { DiffStatus, Hunk } from "./pull-diff.ts";

export type MapStatus = "fail" | "warn" | "pass";

export type MappedFile = {
  path: string;
  /** Its name, without the folder. */
  name: string;
  change: DiffStatus;
  /** Red when a red check names it, amber when one worth a look does. */
  status: MapStatus;
  /** The checks that named it, by their labels. */
  checks: string[];
  added: number;
  removed: number;
  /** Its change on the pull request's Files tab, when the caller made one (`pullFileLink`). */
  link?: string;
};

export type MappedFolder = { dir: string; status: MapStatus; files: MappedFile[] };

const RANK: Record<MapStatus, number> = { pass: 0, warn: 1, fail: 2 };
const worse = (a: MapStatus, b: MapStatus): MapStatus => (RANK[b] > RANK[a] ? b : a);

/** Whether `text` names `path` as a path: not inside a longer one ("a.ts" in "data.ts"). */
function names(text: string, path: string): boolean {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[\\s"'\`(,])${escaped}(?=$|[\\s"'\`):,])`, "m").test(text);
}

/** A changed file: its hunks to count lines from (a /check diff), or the counts (`git diff --numstat`). */
export type ChangedFile = {
  path: string;
  status: DiffStatus;
  hunks?: readonly Hunk[];
  added?: number;
  removed?: number;
};

export function changeMap(diff: readonly ChangedFile[], rows: readonly CheckRow[]): MappedFolder[] {
  const flagged = rows.filter((row) => row.status === "fail" || row.status === "warn");
  const folders = new Map<string, MappedFile[]>();
  for (const file of diff) {
    let status: MapStatus = "pass";
    const checks: string[] = [];
    for (const row of flagged) {
      const text = `${row.detail}\n${row.path ?? ""}\n${row.evidence ?? ""}`;
      if (row.path !== file.path && !names(text, file.path)) continue;
      status = worse(status, row.status === "fail" ? "fail" : "warn");
      checks.push(row.label);
    }
    let added = file.added ?? 0;
    let removed = file.removed ?? 0;
    for (const hunk of file.hunks ?? [])
      for (const line of hunk.lines) {
        if (line.startsWith("+")) added++;
        else if (line.startsWith("-")) removed++;
      }
    const cut = file.path.lastIndexOf("/");
    const dir = cut < 0 ? "" : file.path.slice(0, cut);
    const mapped: MappedFile = {
      path: file.path,
      name: file.path.slice(cut + 1),
      change: file.status,
      status,
      checks,
      added,
      removed,
    };
    folders.set(dir, [...(folders.get(dir) ?? []), mapped]);
  }
  return [...folders.entries()]
    .sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)))
    .map(([dir, files]) => ({
      dir,
      status: files.reduce<MapStatus>((s, f) => worse(s, f.status), "pass"),
      files: files.sort((a, b) => a.name.localeCompare(b.name)),
    }));
}

const MARK: Record<MapStatus, string> = { fail: "🔴 ", warn: "🟡 ", pass: "" };
const CHANGE: Partial<Record<DiffStatus, string>> = {
  added: "new",
  removed: "deleted",
  renamed: "renamed",
};

/** A name or folder in a Markdown cell or list, with what Markdown would read as markup escaped. */
const md = (text: string) => text.replace(/([\\`*_[\]<>|])/g, "\\$1");

/**
 * The picture as Markdown, for Agent Check's comment: a folded section, open when a file is red or
 * worth a look, one line per folder, each file with a mark and what it gained and lost.
 */
/** `link` gives each file its change on the pull request (`pullFileLink`); without it, names are plain. */
export function changeMapMarkdown(
  map: readonly MappedFolder[],
  max = 40,
  link?: (path: string) => string,
): string {
  const files = map.flatMap((folder) => folder.files);
  if (files.length === 0) return "";
  const red = files.filter((f) => f.status === "fail").length;
  const look = files.filter((f) => f.status === "warn").length;
  const summary = [
    `${files.length} ${files.length === 1 ? "file" : "files"}`,
    ...(red > 0 ? [`${red} red`] : []),
    ...(look > 0 ? [`${look} to look at`] : []),
  ].join(", ");
  const lines = [
    `<details${red + look > 0 ? " open" : ""}><summary>What changed: ${summary}</summary>`,
    "",
  ];
  let left = max;
  for (const folder of map) {
    if (left <= 0) break;
    const shown = folder.files.slice(0, left);
    left -= shown.length;
    const items = shown.map((file) => {
      const counts = [
        ...(CHANGE[file.change] ? [CHANGE[file.change]] : []),
        ...(file.added > 0 ? [`+${file.added}`] : []),
        ...(file.removed > 0 ? [`−${file.removed}`] : []),
      ];
      const name = link ? `[${md(file.name)}](${link(file.path)})` : md(file.name);
      return `${MARK[file.status]}${name}${counts.length > 0 ? ` (${counts.join(" ")})` : ""}`;
    });
    lines.push(`- **${folder.dir ? md(`${folder.dir}/`) : "./"}** ${items.join(" · ")}`);
  }
  if (files.length > max) lines.push(`- and ${files.length - max} more`);
  lines.push("", "🔴 named by a red check · 🟡 by one worth a look", "", "</details>");
  return lines.join("\n");
}
