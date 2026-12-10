/**
 * What a pull request changed, as a picture: its files by folder, each marked by the checks that
 * named it (red, or worth a look) and by how much it changed. Greptile's summaries draw the change;
 * this is the same idea kept to what the checks know.
 */
import type { CheckRow } from "@/lib/workspace/checks";
import type { DiffFile, DiffStatus } from "./pull-diff";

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
};

export type MappedFolder = { dir: string; status: MapStatus; files: MappedFile[] };

const RANK: Record<MapStatus, number> = { pass: 0, warn: 1, fail: 2 };
const worse = (a: MapStatus, b: MapStatus): MapStatus => (RANK[b] > RANK[a] ? b : a);

/** Whether `text` names `path` as a path: not inside a longer one ("a.ts" in "data.ts"). */
function names(text: string, path: string): boolean {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[\\s"'\`(,])${escaped}(?=$|[\\s"'\`):,])`, "m").test(text);
}

export function changeMap(
  diff: ReadonlyArray<Pick<DiffFile, "path" | "status" | "hunks">>,
  rows: readonly CheckRow[],
): MappedFolder[] {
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
    let added = 0;
    let removed = 0;
    for (const hunk of file.hunks)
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
