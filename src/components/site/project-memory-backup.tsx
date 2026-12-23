import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  exportMemoryBackup,
  MEMORY_BACKUP_MAX_BYTES,
  parseMemoryBackup,
  planMemoryImport,
  type MemoryBackup,
  type MemoryImportMode,
  type MemoryImportRow,
} from "@/lib/agent/memory-backup";
import {
  memoryNoteOrigin,
  memoryNoteStatus,
  type MemoryNote,
  type ProjectMemory,
} from "@/lib/agent/project-memory";

const actionLabels: Record<MemoryImportRow["action"], string> = {
  add: "Add",
  unchanged: "Already present",
  duplicate: "Duplicate — skip",
  conflict: "ID conflict — keep current",
  replace: "Replace",
  remove: "Remove",
};

function NoteVersion({ label, note }: { label: string; note: MemoryNote }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-xs text-muted" title={note.id}>
        {label} · {note.kind} · {memoryNoteStatus(note)} · Ref {note.id.slice(0, 8)}
      </p>
      <p className="text-xs text-muted">{memoryNoteOrigin(note)}</p>
      <p className="whitespace-pre-wrap break-words text-sm">{note.text}</p>
    </div>
  );
}

function ReviewRow({ row }: { row: MemoryImportRow }) {
  return (
    <li className="space-y-2 border-b border-border py-2 last:border-b-0">
      <p className="text-xs font-medium">{actionLabels[row.action]}</p>
      {row.before && (
        <NoteVersion
          label={row.action === "duplicate" ? "Matching kept note" : "Current"}
          note={row.before}
        />
      )}
      {row.action === "add" && row.after && <NoteVersion label="After import" note={row.after} />}
      {(row.action === "conflict" || row.action === "duplicate" || row.action === "replace") &&
        row.incoming && <NoteVersion label="Backup" note={row.incoming} />}
    </li>
  );
}

export function ProjectMemoryBackup({
  memory,
  busy,
  draftOpen,
  onApply,
}: {
  memory: ProjectMemory;
  busy: boolean;
  draftOpen: boolean;
  onApply: (
    notes: MemoryNote[],
    revision: number,
    mode: MemoryImportMode,
  ) => Promise<boolean | undefined>;
}) {
  const group = useId();
  const request = useRef(0);
  const [reading, setReading] = useState(false);
  const [backup, setBackup] = useState<MemoryBackup | null>(null);
  const [reviewedRevision, setReviewedRevision] = useState<number | null>(null);
  const [mode, setMode] = useState<MemoryImportMode>("merge");
  const [confirmed, setConfirmed] = useState(false);
  const [failedSnapshot, setFailedSnapshot] = useState<ProjectMemory | null>(null);
  const [error, setError] = useState("");
  const plan = backup ? planMemoryImport(memory, backup, mode) : null;
  const stale = plan !== null && reviewedRevision !== plan.baseRevision;
  const needsReload = failedSnapshot === memory;

  function clearReview() {
    request.current++;
    setReading(false);
    setBackup(null);
    setReviewedRevision(null);
    setMode("merge");
    setConfirmed(false);
    setFailedSnapshot(null);
    setError("");
  }

  async function choose(file: File | undefined) {
    clearReview();
    if (!file) return;
    const sequence = request.current;
    if (file.size > MEMORY_BACKUP_MAX_BYTES) {
      setError("Backup exceeds the 128 KiB file limit.");
      return;
    }
    setReading(true);
    try {
      const parsed = parseMemoryBackup(await file.text());
      if (sequence !== request.current) return;
      setBackup(parsed);
      setReviewedRevision(memory.revision);
    } catch (err) {
      if (sequence === request.current)
        setError(err instanceof Error ? err.message : "Could not read backup.");
    } finally {
      if (sequence === request.current) setReading(false);
    }
  }

  function download() {
    try {
      const json = exportMemoryBackup(memory);
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `aperture-project-memory-r${memory.revision}.json`;
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setError("");
    } catch {
      setError("Could not create a memory backup.");
    }
  }

  return (
    <details className="min-w-0 rounded-lg border border-border p-3">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
        Memory backup and restore
      </summary>
      <div className="space-y-3 pt-2">
        <p className="text-xs text-muted">
          Export all saved notes, including archived and disabled notes. The JSON file contains
          private note text in plaintext; keep it somewhere safe. Retrieval statistics, project
          identity and permissions are not included.
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-11"
          disabled={busy}
          onClick={download}
        >
          Download memory backup
        </Button>
        <p className="text-xs text-muted">
          Review an Aperture backup before importing into this project. Nothing is saved when you
          select a file. Existing retrieval counts for surviving note IDs stay with this project.
        </p>
        {draftOpen && (
          <p className="text-xs text-muted">Save or cancel your note draft before importing.</p>
        )}
        <label className="block min-w-0 text-sm">
          Choose backup JSON
          <input
            type="file"
            accept=".json,application/json"
            className="mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-border bg-bg p-2 text-xs"
            disabled={busy || draftOpen}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              void choose(file);
            }}
          />
        </label>
        {reading && (
          <p role="status" className="text-xs text-muted">
            Reading backup…
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {backup && plan && (
          <section aria-label="Review memory backup" className="space-y-3">
            <p className="text-xs text-muted">
              Backup revision {backup.sourceRevision} · {backup.notes.length} notes · Current
              revision {memory.revision}
            </p>
            <fieldset disabled={busy || draftOpen} className="space-y-2">
              <legend className="text-sm font-medium">Import method</legend>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name={group}
                  checked={mode === "merge"}
                  onChange={() => {
                    setMode("merge");
                    setConfirmed(false);
                  }}
                />
                <span>
                  Add missing notes (disabled). Keep all current notes and skip duplicates or ID
                  conflicts.
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name={group}
                  checked={mode === "restore"}
                  onChange={() => {
                    setMode("restore");
                    setConfirmed(false);
                  }}
                />
                <span>
                  Restore entire backup. Replace the saved note list, including order and enabled or
                  archived states.
                </span>
              </label>
            </fieldset>
            <p role="status" className="text-xs font-medium">
              {plan.rows.filter((row) => row.action === "add").length} to add ·{" "}
              {plan.rows.filter((row) => row.action === "replace").length} to replace ·{" "}
              {plan.rows.filter((row) => row.action === "remove").length} to remove ·{" "}
              {
                plan.rows.filter((row) => row.action === "conflict" || row.action === "duplicate")
                  .length
              }{" "}
              skipped · {plan.next.length} resulting notes
            </p>
            {plan.rows.length > 0 && (
              <>
                <p className="text-xs text-muted">
                  Scroll the list to review all {plan.rows.length} entries.
                </p>
                <ul
                  aria-label="Backup change review"
                  tabIndex={0}
                  className="max-h-64 overflow-y-auto rounded-lg border border-border px-3"
                >
                  {plan.rows.map((row) => (
                    <ReviewRow key={row.incoming?.id ?? row.before!.id} row={row} />
                  ))}
                </ul>
              </>
            )}
            {mode === "restore" && (
              <div className="space-y-2">
                <p className="text-xs text-muted">
                  Download a current backup first if you may need to undo this restore.
                </p>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={confirmed && !stale}
                    disabled={busy || draftOpen || stale || !plan.changed || !!plan.error}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  <span>
                    I reviewed the changes. Restoring can permanently remove current notes and
                    enable backed-up notes for future runs.
                  </span>
                </label>
              </div>
            )}
            {plan.error && (
              <p role="alert" className="text-sm text-danger">
                {plan.error}
              </p>
            )}
            {!plan.changed && (
              <p className="text-xs text-muted">No changes to save for this import method.</p>
            )}
            {stale && (
              <div className="space-y-2">
                <p role="alert" className="text-sm text-warn">
                  {needsReload
                    ? "The save failed. Reload notes before reviewing again."
                    : "The review is no longer current. Review the newly loaded revision before saving."}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  disabled={busy || draftOpen || needsReload}
                  onClick={() => {
                    setReviewedRevision(memory.revision);
                    setFailedSnapshot(null);
                    setConfirmed(false);
                  }}
                >
                  Review current revision
                </Button>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={mode === "restore" ? "danger" : "default"}
                className="min-h-11"
                disabled={
                  busy ||
                  draftOpen ||
                  reading ||
                  stale ||
                  !!plan.error ||
                  !plan.changed ||
                  (mode === "restore" && !confirmed)
                }
                onClick={async () => {
                  if (stale || plan.error || !plan.changed || (mode === "restore" && !confirmed))
                    return;
                  if (await onApply(plan.next, plan.baseRevision, mode)) clearReview();
                  else {
                    setReviewedRevision(null);
                    setFailedSnapshot(memory);
                    setConfirmed(false);
                  }
                }}
              >
                {mode === "merge" ? "Import missing notes" : "Restore backup"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-11"
                disabled={busy}
                onClick={clearReview}
              >
                Cancel import
              </Button>
            </div>
          </section>
        )}
      </div>
    </details>
  );
}
