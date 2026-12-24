import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { getProjectMemory } from "@/lib/agent/memory-api";
import { previewMemoryContext } from "@/lib/agent/memory-context-preview";
import { CONTEXT_LIMIT, type ProjectMemory } from "@/lib/agent/project-memory";
import { memoryTask } from "@/lib/agent/subject";
import { useWorkspace } from "@/lib/workspace/store";

type LoadState =
  | { projectId: string; status: "ready"; memory: ProjectMemory }
  | { projectId: string; status: "error" };

export function MemoryContextPreview({ projectId, draft }: { projectId: string; draft: string }) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [loaded, setLoaded] = useState<LoadState | null>(null);
  const files = useWorkspace((s) => s.files);
  const activePath = useWorkspace((s) => s.activePath);
  const history = useWorkspace((s) => s.messages);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void getProjectMemory({ data: { projectId } })
      .then((memory) => {
        if (active) setLoaded({ projectId, status: "ready", memory });
      })
      .catch(() => {
        if (active) setLoaded({ projectId, status: "error" });
      });
    return () => {
      active = false;
    };
  }, [open, projectId, refresh]);

  // The parent keys this component by user and project. Also reject a stale
  // result by scope here, independently of that remount.
  const current = loaded?.projectId === projectId ? loaded : null;
  const preview =
    current?.status === "ready"
      ? previewMemoryContext(
          current.memory.notes,
          memoryTask({
            instruction: draft.trim(),
            history,
            activePath,
            files: Object.entries(files).map(([path, content]) => ({ path, content })),
          }),
        )
      : null;

  return (
    <div className="mt-1 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 px-2"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => {
            setLoaded(null);
            setOpen(!open);
          }}
        >
          {open ? "Hide memory preview" : "Preview project memory"}
        </Button>
        {open && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 px-2"
            disabled={!current}
            onClick={() => {
              setLoaded(null);
              setRefresh((n) => n + 1);
            }}
          >
            Refresh memory
          </Button>
        )}
      </div>
      {open && (
        <section
          id={panelId}
          aria-label="Project memory context preview"
          className="space-y-2 rounded-lg border border-border bg-bg p-3 text-fg"
        >
          <p className="text-xs text-muted">
            Reference notes for this draft, in context order. When not all of them fit, those
            closest to the draft and to the files it is about are included. Actual runs may reload
            newer notes or add task details that change the selection. This is not the full agent
            prompt.
          </p>
          {!current && (
            <p role="status" className="text-xs text-muted">
              Loading project memory…
            </p>
          )}
          {current?.status === "error" && (
            <p role="alert" className="text-xs text-danger">
              Could not load project memory. Try refreshing.
            </p>
          )}
          {preview && (
            <>
              <p role="status" className="text-xs font-medium">
                {preview.entries.length} included · {preview.characters}/{CONTEXT_LIMIT} memory
                characters
              </p>
              <p className="text-xs text-muted">
                Excluded: {preview.excluded.disabled} disabled · {preview.excluded.archived}{" "}
                archived · {preview.excluded.budget} over the context limit
              </p>
              {preview.entries.length > 0 ? (
                <ol
                  aria-label="Included memories in context order"
                  tabIndex={0}
                  className="max-h-40 list-decimal space-y-2 overflow-y-auto pr-2 pl-5"
                >
                  {preview.entries.map((entry) => (
                    <li key={entry.id} className="break-words text-xs">
                      <p className="font-medium">{entry.category}</p>
                      <p className="whitespace-pre-wrap">{entry.note}</p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-xs text-muted">No project notes included in this preview.</p>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
