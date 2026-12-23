import { useEffect, useState, useRef } from "react";
import { reviewMemory } from "@/lib/agent/memory-review";
import { Button } from "@/components/ui/button";
import { getProjectMemory, saveProjectMemory } from "@/lib/agent/memory-api";
import {
  activeContext,
  CONTEXT_LIMIT,
  MAX_NOTES,
  memoryKinds,
  memoryNotes,
  NOTE_LENGTH,
  type MemoryNote,
  type ProjectMemory,
} from "@/lib/agent/project-memory";

type Kind = MemoryNote["kind"];
export function ProjectMemorySettings({ projectId }: { projectId: string }) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const [data, setData] = useState<ProjectMemory | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>("Decision");
  const [text, setText] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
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
    setEditing(null);
    setText("");
    setEnabled(true);
    setKind("Decision");
    setError("");
  }
  async function save(notes: MemoryNote[], message: string) {
    if (!data || busy) return;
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
  const findings = reviewMemory(notes);
  return (
    <section aria-label="Shared project memory" className="space-y-3 border-t border-border pt-4">
      <h3 className="text-sm font-medium">Shared project memory</h3>
      <p className="text-xs text-muted">
        Enabled notes go to this project’s Composer models, including reviewers and scheduled runs.
        Keep secrets out. Changes apply on the next run.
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
              ? `${status} ${notes.length}/${MAX_NOTES} notes · ${used}/${CONTEXT_LIMIT} context characters`
              : ""}
        </p>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setEditing(null);
            setReload((n) => n + 1);
          }}
        >
          Reload notes
        </Button>
      </div>
      {data && (
        <>
          <form
            className="space-y-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!text.trim()) return;
              const note = { id: editing ?? crypto.randomUUID(), text, kind, enabled };
              const next = editing
                ? notes.map((n) => (n.id === editing ? note : n))
                : [...notes, note];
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
          {findings.length > 0 && (
            <section
              aria-label="Memory review"
              className="space-y-2 rounded-lg border border-border p-3"
            >
              <h4 className="text-sm font-medium">Memory review</h4>
              <p className="text-xs text-muted">
                Review possible conflicts or duplicates below. No notes are changed automatically.
              </p>
              {findings.map((finding) => (
                <div
                  key={finding.first + ":" + finding.second}
                  className="space-y-1 text-xs break-words"
                >
                  <p className="font-medium">
                    {finding.kind === "duplicate" ? "Duplicate notes" : "Possible conflict"}
                  </p>
                  <p>{notes.find((n) => n.id === finding.first)?.text}</p>
                  <p>{notes.find((n) => n.id === finding.second)?.text}</p>
                </div>
              ))}
            </section>
          )}
          {notes.map((note) => (
            <article key={note.id} className="space-y-2 rounded-lg border border-border p-3">
              <p className="text-xs font-medium">
                {note.kind} · {note.enabled ? "Enabled" : "Disabled"}
              </p>
              <p className="whitespace-pre-wrap break-words text-sm">{note.text}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy || !!editing || !!text}
                  onClick={() => {
                    editor.current?.focus();
                    setEditing(note.id);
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
                  disabled={busy || !!editing}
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
