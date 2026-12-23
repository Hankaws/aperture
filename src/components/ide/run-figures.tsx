import { ChevronRight } from "lucide-react";
import type { RunFigures } from "@/lib/agent/figures";
import { figuresLine, figuresNotes, figuresRows, ownerOf } from "@/lib/agent/figures-text";

/** What a finished, failed or stopped run used: one quiet line, and the rest once it is opened. */
export function RunFiguresLine({ figures }: { figures: RunFigures | undefined }) {
  if (!figures) return null;
  return (
    <details className="group mt-2 min-w-0 text-xs text-subtle" data-run-figures>
      <summary className="flex min-h-6 cursor-pointer list-none items-center gap-1 tabular-nums hover:text-fg [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="size-3 shrink-0 transition-transform group-open:rotate-90"
          aria-hidden
        />
        <span className="min-w-0 break-words">
          <span className="sr-only">This run used: </span>
          {figuresLine(figures)}
        </span>
      </summary>
      <div className="mt-1 space-y-2 rounded-lg border border-border bg-bg p-2 leading-relaxed text-muted">
        {figures.models.map((row) => (
          <div key={`${row.provider} ${row.model}`}>
            <p className="break-words font-medium text-fg">
              {row.model} · {ownerOf(row)}
            </p>
            <dl className="mt-0.5 grid grid-cols-[auto_1fr] gap-x-3 tabular-nums">
              {figuresRows(row).map(([name, value]) => (
                <div key={name} className="contents">
                  <dt>{name}</dt>
                  <dd className="min-w-0 break-words text-fg">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
        {figuresNotes(figures).map((note) => (
          <p key={note} className="text-pretty">
            {note}
          </p>
        ))}
      </div>
    </details>
  );
}
