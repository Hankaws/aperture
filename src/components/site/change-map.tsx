import type { MappedFolder, MapStatus } from "@/lib/github/change-map";
import { cn } from "@/lib/utils";

/** How many files the picture shows before it says how many more there are. */
const SHOWN = 40;

const DOT: Record<MapStatus, string> = { fail: "bg-danger", warn: "bg-warn", pass: "bg-ok/60" };
const CHANGE: Record<string, string> = { added: "new", removed: "deleted", renamed: "renamed" };

/**
 * What the pull request changed, at a glance: its files by folder, a dot for what the checks
 * found in each (red, worth a look, or nothing), and how many lines it gained and lost.
 */
export function ChangeMap({ map }: { map: MappedFolder[] }) {
  const total = map.reduce((n, f) => n + f.files.length, 0);
  if (total === 0) return null;
  let left = SHOWN;
  const red = map.flatMap((f) => f.files).filter((f) => f.status === "fail").length;
  const look = map.flatMap((f) => f.files).filter((f) => f.status === "warn").length;
  return (
    <section
      className="border-b border-border px-4 py-4 sm:px-5"
      aria-labelledby="change-map-title"
      data-change-map
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="change-map-title" className="text-sm font-medium">
          What changed
        </h3>
        <p className="text-xs text-subtle">
          {total} {total === 1 ? "file" : "files"}
          {red > 0 && `, ${red} red`}
          {look > 0 && `, ${look} to look at`}
        </p>
      </div>
      <ul className="mt-3 space-y-2.5">
        {map.map((folder) => {
          if (left <= 0) return null;
          const files = folder.files.slice(0, left);
          left -= files.length;
          return (
            <li key={folder.dir} data-folder={folder.dir} data-status={folder.status}>
              <p className="font-mono text-xs text-subtle">
                {folder.dir ? `${folder.dir}/` : "./"}
              </p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {files.map((file) => (
                  <li
                    key={file.path}
                    className={cn(
                      "relative inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-xs",
                      file.link && "hover:border-fg/40",
                      file.status === "fail"
                        ? "border-danger/40 bg-danger/10"
                        : file.status === "warn"
                          ? "border-warn/40 bg-warn/10"
                          : "border-border bg-elevated",
                    )}
                    title={
                      file.checks.length > 0
                        ? `${file.path}${file.line ? ` line ${file.line}` : ""}: ${file.checks.join(", ")}`
                        : `${file.path}: nothing found`
                    }
                    data-file={file.path}
                    data-status={file.status}
                  >
                    <span
                      className={cn("size-1.5 shrink-0 rounded-full", DOT[file.status])}
                      aria-hidden
                    />
                    {file.link ? (
                      // The whole chip opens the file's change on GitHub (the link's ::after covers it).
                      <a
                        href={file.link}
                        target="_blank"
                        rel="noreferrer"
                        className="truncate font-mono text-fg after:absolute after:inset-0 after:content-[''] hover:underline"
                      >
                        {file.name}
                      </a>
                    ) : (
                      <span className="truncate font-mono text-fg">{file.name}</span>
                    )}
                    {CHANGE[file.change] && (
                      <span className="text-subtle">{CHANGE[file.change]}</span>
                    )}
                    <span className="shrink-0 font-mono tabular-nums">
                      {file.added > 0 && <span className="text-ok">+{file.added}</span>}
                      {file.added > 0 && file.removed > 0 && " "}
                      {file.removed > 0 && <span className="text-danger">−{file.removed}</span>}
                    </span>
                    <span className="sr-only">
                      {file.status === "fail"
                        ? `, red: ${file.checks.join(", ")}`
                        : file.status === "warn"
                          ? `, worth a look: ${file.checks.join(", ")}`
                          : ", nothing found"}
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
      {total > SHOWN && (
        <p className="mt-2 text-xs text-subtle">and {total - SHOWN} more, not drawn here</p>
      )}
    </section>
  );
}
