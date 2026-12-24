import { useEffect, useState, useRef } from "react";
import { Button } from "@/components/ui/button";
import { ProjectMemoryBackup } from "./project-memory-backup";
import { ProjectMemoryReview } from "./project-memory-review";
import {
  DEFAULT_MEMORY_VIEW,
  memoryEditChanged,
  memoryAdvisories,
  reviewMemory,
  type MemoryView,
} from "@/lib/agent/memory-review";
import { getProjectMemory, saveProjectMemory } from "@/lib/agent/memory-api";
import {
  activeContext,
  CONTEXT_LIMIT,
  MAX_NOTES,
  memoryKinds,
  memoryNoteOrigin,
  memoryNoteStatus,
  setMemoryArchived,
  memoryNotes,
  NOTE_LENGTH,
  type MemoryNote,
  type MemoryUsage,
  type ProjectMemoryOverview,
} from "@/lib/agent/project-memory";

type Kind = MemoryNote["kind"];

function usageLabel(usage: MemoryUsage | undefined) {
  if (!usage) return "No recorded server retrievals";
  return `${usage.retrievals} server retrieval${usage.retrievals === 1 ? "" : "s"} · Last retrieved ${new Date(
    usage.lastRetrievedAt,
  ).toLocaleString()}`;
}
export function ProjectMemorySettings({ projectId }: { projectId: string }) {
  // Remount drafts and in-flight file reads when switching projects, even if the caller does not key the panel.
  return <ProjectMemorySettingsPanel key={projectId} projectId={projectId} />;
}

function ProjectMemorySettingsPanel({ projectId }: { projectId: string }) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const [data, setData] = useState<ProjectMemoryOverview | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(true);
  const [editingNote, setEditingNote] = useState<MemoryNote | null>(null);
  const editing = editingNote?.id ?? null;
  const [kind, setKind] = useState<Kind>("Decision");
  const [text, setText] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [view, setView] = useState<MemoryView>({ ...DEFAULT_MEMORY_VIEW });
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError("");
    void getProjectMemory({ data: { projectId } })
      .then((result) => {
        if (!active) return;
        setData(result);
        setStatus("");
      })
      .catch(() => {
        if (active) setError("Could not load project memory.");
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, reload]);
  function reset() {
    setEditingNote(null);
    setText("");
    setEnabled(true);
    setKind("Decision");
    setError("");
  }
  async function save(notes: MemoryNote[], message: string, expectedRevision = data?.revision) {
    if (!data || busy || data.revision !== expectedRevision) return;
    const parsed = memoryNotes.safeParse(notes);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the note.");
      return;
    }
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const saved = await saveProjectMemory({
        data: { projectId, revision: data.revision, notes: parsed.data },
      });
      setData(saved);
      setStatus(message);
      return true;
    } catch {
      setError(
        "Could not save. Reload to check for changes from another session. Your draft will be kept.",
      );
    } finally {
      setBusy(false);
    }
  }
  const notes = data?.notes ?? [];
  const used = activeContext(notes).length;
  const archivedCount = notes.filter((note) => note.archived).length;
  const visibleNotes = reviewMemory(notes, data?.usage ?? {}, view);
  const advisories = memoryAdvisories(notes);
  const notesById = new Map(notes.map((note) => [note.id, note]));
  return (
    <section aria-label="Shared project memory" className="space-y-3 border-t border-border pt-4">
      <h3 className="text-sm font-medium">Shared project memory</h3>
      <p className="text-xs text-muted">
        Enabled notes go to this project’s Composer models, including reviewers and scheduled runs.
        When they are longer than {CONTEXT_LIMIT} characters together, each run gets the ones
        closest to its task. Archive notes to keep them out of future runs without deleting them.
        Archived notes still count toward the note limit. Keep secrets out. Changes apply on the
        next run.
      </p>
      <p className="text-xs text-muted">
        Server retrievals count context selections, not successful runs or model attention. Local
        model retrievals are not counted. Reload notes to refresh these statistics.
      </p>
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-xs text-muted">
          {busy
            ? "Loading or saving…"
            : data
              ? `${status} ${notes.length}/${MAX_NOTES} notes (${archivedCount} archived) · ${
                  used > CONTEXT_LIMIT
                    ? `${used} characters enabled, up to ${CONTEXT_LIMIT} go with each run`
                    : `${used}/${CONTEXT_LIMIT} characters${used ? ", all go with each run" : ""}`
                }`
              : ""}
        </p>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setReload((n) => n + 1);
          }}
        >
          Reload notes
        </Button>
      </div>
      {data && (
        <>
          <ProjectMemoryBackup
            memory={data}
            busy={busy}
            draftOpen={!!editing || !!text}
            onApply={(next, revision, mode) =>
              save(
                next,
                mode === "merge" ? "Missing notes imported, disabled." : "Memory backup restored.",
                revision,
              )
            }
          />
          <form
            className="space-y-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!text.trim()) return;
              const previous = notes.find((n) => n.id === editing);
              if (editing && (!previous || previous.archived)) {
                setError("Restore or reload the note before editing.");
                return;
              }
              if (previous && editingNote && memoryEditChanged(editingNote, previous)) {
                setError(
                  "The saved note changed while you were editing. Copy your draft, cancel, and reopen the note to review the latest version.",
                );
                return;
              }
              const draft = { text, kind, enabled };
              const next: MemoryNote[] = previous
                ? notes.map((n) => (n.id === previous.id ? { ...n, ...draft } : n))
                : [...notes, { id: crypto.randomUUID(), ...draft, origin: "manual" }];
              if (await save(next, editing ? "Note updated." : "Note saved.")) reset();
            }}
          >
            <fieldset disabled={busy} className="space-y-2">
              <label className="block text-sm">
                Category
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as Kind)}
                  className="mt-1 block min-h-10 w-full rounded-lg border border-border bg-bg px-2 text-fg"
                >
                  {memoryKinds.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Project note
                <textarea
                  ref={editor}
                  required
                  rows={3}
                  maxLength={NOTE_LENGTH}
                  className="mt-1 block w-full rounded-lg border border-border bg-transparent p-2"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Example: Store timestamps in UTC and convert them in the UI."
                />
              </label>
              <label className="flex min-h-8 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                Include in future runs
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  size="sm"
                  disabled={!text.trim() || (!editing && notes.length >= MAX_NOTES)}
                >
                  {editing ? "Update note" : "Add note"}
                </Button>
                {(text || editing) && (
                  <Button type="button" size="sm" variant="ghost" onClick={reset}>
                    Cancel
                  </Button>
                )}
              </div>
            </fieldset>
          </form>
          {advisories.length > 0 && (
            <details className="space-y-2 rounded-lg border border-border p-3">
              <summary className="cursor-pointer text-sm font-medium">
                Review {advisories.length} memory{" "}
                {advisories.length === 1 ? "advisory" : "advisories"}
              </summary>
              <p className="text-xs text-muted">
                Literal duplicates or possible opposing wording among enabled notes. These are
                suggestions for review, not proof of conflict. No notes are changed.
              </p>
              <ul className="max-h-64 space-y-2 overflow-y-auto">
                {advisories.map((finding) => (
                  <li
                    key={finding.first + ":" + finding.second}
                    className="space-y-1 rounded border border-border p-2 text-xs"
                  >
                    <p className="font-medium">
                      {finding.kind === "duplicate" ? "Normalized duplicate" : "Possible conflict"}
                    </p>
                    <p className="whitespace-pre-wrap break-words">
                      {notesById.get(finding.first)?.text}
                    </p>
                    <p className="whitespace-pre-wrap break-words">
                      {notesById.get(finding.second)?.text}
                    </p>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <ProjectMemoryReview
            view={view}
            onChange={setView}
            shown={visibleNotes.length}
            total={notes.length}
          />
          {visibleNotes.map((note) => (
            <article key={note.id} className="space-y-2 rounded-lg border border-border p-3">
              <p className="text-xs font-medium">
                {note.kind} · {memoryNoteStatus(note)}
              </p>
              <p className="text-xs text-muted">{memoryNoteOrigin(note)}</p>
              <p className="text-xs text-muted" title={note.id}>
                Reference {note.id.slice(0, 8)} · {usageLabel(data.usage[note.id])}
              </p>
              <p className="whitespace-pre-wrap break-words text-sm">{note.text}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy || !!editing || !!text || !!note.archived}
                  onClick={() => {
                    editor.current?.focus();
                    setEditingNote(note);
                    setText(note.text);
                    setKind(note.kind);
                    setEnabled(note.enabled);
                    setStatus("");
                    setError("");
                  }}
                >
                  Edit
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || !!editing || !!note.archived}
                  onClick={() =>
                    void save(
                      notes.map((n) => (n.id === note.id ? { ...n, enabled: !n.enabled } : n)),
                      note.enabled ? "Note disabled." : "Note enabled.",
                    )
                  }
                >
                  {note.enabled ? "Disable" : "Enable"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || !!editing}
                  onClick={() =>
                    void save(
                      notes.map((n) => (n.id === note.id ? setMemoryArchived(n, !n.archived) : n)),
                      note.archived ? "Note restored, still disabled." : "Note archived.",
                    )
                  }
                >
                  {note.archived ? "Restore" : "Archive"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy || !!editing}
                  onClick={() => {
                    if (window.confirm("Delete this project note?"))
                      void save(
                        notes.filter((n) => n.id !== note.id),
                        "Note deleted.",
                      );
                  }}
                >
                  Delete
                </Button>
              </div>
            </article>
          ))}
        </>
      )}
    </section>
  );
}
