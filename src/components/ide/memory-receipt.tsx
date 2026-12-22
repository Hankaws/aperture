import { backgroundReceiptsForProject, receiptForProject } from "@/lib/agent/memory-receipt";
import { CONTEXT_LIMIT } from "@/lib/agent/project-memory";

export function MemoryReceipt({
  receipt,
  projectId,
  label,
}: {
  receipt: unknown;
  projectId: string | null;
  label?: string;
}) {
  const saved = receiptForProject(receipt, projectId);
  if (!saved) return null;
  return (
    <details className="mt-2 min-w-0 rounded-lg border border-border bg-bg p-2 text-xs text-fg">
      <summary className="min-h-11 cursor-pointer py-3 font-medium">
        Memory context receipt{label ? ` · ${label}` : ""} · {saved.entries.length}{" "}
        {saved.entries.length === 1 ? "note" : "notes"}
      </summary>
      <div className="space-y-2 px-1 pt-2 pb-1">
        <p className="text-muted">
          Revision {saved.revision} · {saved.source === "local" ? "Local model" : "Server model"} ·{" "}
          {saved.characters}/{CONTEXT_LIMIT} memory characters
        </p>
        {saved.entries.length ? (
          <ol
            aria-label="Selected memory references in context order"
            className="list-decimal space-y-1 pl-5"
          >
            {saved.entries.map((entry) => (
              <li key={entry.id} className="break-words">
                {entry.category} · <span title={entry.id}>Reference {entry.id.slice(0, 8)}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-muted">No project notes were selected.</p>
        )}
        <p className="text-muted">
          References match the saved selection for this turn, not current note text or proof of
          model attention.
        </p>
      </div>
    </details>
  );
}

/** The browser may have selected a different saved revision for its automatic fix. */
export function BackgroundMemoryReceipts({
  receipts,
  projectId,
}: {
  receipts: unknown;
  projectId: string | null;
}) {
  const saved = backgroundReceiptsForProject(receipts, projectId);
  if (!saved) return null;
  return (
    <div role="group" aria-label="Background model turn memory receipts">
      {saved.map(({ turn, receipt }) => (
        <MemoryReceipt
          key={turn}
          receipt={receipt}
          projectId={projectId}
          label={turn === "initial" ? "Initial turn" : "Automatic fix"}
        />
      ))}
    </div>
  );
}
