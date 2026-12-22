import { useState } from "react";
import { Button } from "@/components/ui/button";
import { getProjectMemory, saveProjectMemory } from "@/lib/agent/memory-api";
import {
  prepareMemoryApproval,
  type MemoryReview,
  type Suggestion,
} from "@/lib/agent/memory-suggestions";
import { memoryKinds, memoryNoteStatus, NOTE_LENGTH } from "@/lib/agent/project-memory";
import { useWorkspace } from "@/lib/workspace/store";

export function MemorySuggestion({
  projectId,
  messageId,
  suggestion,
}: {
  projectId: string;
  messageId: string;
  suggestion: Suggestion;
}) {
  const [text, setText] = useState(suggestion.text);
  const [kind, setKind] = useState(suggestion.kind);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState<MemoryReview | null>(null);
  function current() {
    const ws = useWorkspace.getState();
    const last = ws.messages.at(-1);
    return (
      ws.projectId === projectId &&
      !ws.agentRunning &&
      last?.id === messageId &&
      last.memoryProjectId === projectId &&
      !last.memorySuggestionState
    );
  }
  function finish(state: "dismissed" | "saved") {
    const ws = useWorkspace.getState();
    if (ws.projectId === projectId) ws.patchMessage(messageId, { memorySuggestionState: state });
  }
  async function approve() {
    if (busy || !current()) return;
    setBusy(true);
    setError("");
    try {
      const memory = await getProjectMemory({ data: { projectId } });
      if (!current()) return;
      let next;
      try {
        const decision = prepareMemoryApproval(memory, { kind, text }, review);
        if (decision.status === "review") {
          setReview(decision.review);
          return;
        }
        next = decision.memory;
      } catch (reason) {
        setReview(null);
        setError(reason instanceof Error ? reason.message : "Check the proposed note.");
        return;
      }
      await saveProjectMemory({ data: { projectId, ...next } });
      finish("saved");
    } catch {
      setError(
        "Could not save this note. Your draft is unchanged. Check project memory and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="mt-3 space-y-2 rounded-xl border border-border bg-bg p-3"
      aria-label="Project memory suggestion"
    >
      <h4 className="text-sm font-medium">Remember this for the project?</h4>
      <p className="text-xs text-muted">
        {suggestion.reason} Approving adds an enabled note for future runs, including scheduled
        tasks.
      </p>
      <fieldset disabled={busy} className="space-y-2">
        <label className="block text-xs">
          Category
          <select
            className="mt-1 block min-h-9 w-full rounded-md border border-border bg-bg px-2 text-sm"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as Suggestion["kind"]);
              setReview(null);
              setError("");
            }}
          >
            {memoryKinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label className="block text-xs">
          Proposed note
          <textarea
            value={text}
            maxLength={NOTE_LENGTH}
            rows={3}
            onChange={(e) => {
              setText(e.target.value);
              setReview(null);
              setError("");
            }}
            className="mt-1 block w-full rounded-md border border-border bg-transparent p-2 text-sm"
          />
        </label>
        {review && (
          <div role="status" className="space-y-2 rounded-md border border-border p-2">
            <p className="text-sm font-medium">Review related project notes</p>
            <p className="text-xs text-muted">
              These notes use similar wording and may not agree. Keeping both leaves the existing
              notes unchanged. Edit or dismiss your suggestion if it should not be saved.
            </p>
            <ul className="space-y-2">
              {review.related.map((note) => (
                <li
                  key={note.id}
                  className="break-words rounded-md border border-border p-2 text-xs"
                >
                  <span className="font-medium">
                    {note.kind}
                    {" · " + memoryNoteStatus(note)}
                  </span>
                  <p className="mt-1 whitespace-pre-wrap">{note.text}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={!text.trim()} onClick={() => void approve()}>
            {busy ? "Checking…" : review ? "Keep both and save" : "Approve and save"}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => finish("dismissed")}>
            Dismiss
          </Button>
        </div>
      </fieldset>
    </section>
  );
}
