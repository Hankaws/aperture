import { memoryNoteStatus, type MemoryNote, type ProjectMemoryOverview } from "./project-memory.ts";

export type MemoryView = {
  search: string;
  category: "all" | MemoryNote["kind"];
  status: "all" | "Enabled" | "Disabled" | "Archived";
  usage: "all" | "recorded" | "unrecorded";
  order: "saved" | "most" | "fewest" | "recent";
};

export const DEFAULT_MEMORY_VIEW: Readonly<MemoryView> = {
  search: "",
  category: "all",
  status: "all",
  usage: "all",
  order: "saved",
};

export function isDefaultMemoryView(view: MemoryView) {
  return (
    view.search === DEFAULT_MEMORY_VIEW.search &&
    view.category === DEFAULT_MEMORY_VIEW.category &&
    view.status === DEFAULT_MEMORY_VIEW.status &&
    view.usage === DEFAULT_MEMORY_VIEW.usage &&
    view.order === DEFAULT_MEMORY_VIEW.order
  );
}

/** A reload may advance the revision, but it must not silently replace a
 * changed note with the older text or enabled state from an open editor.
 */
export function memoryEditChanged(original: MemoryNote, latest: MemoryNote): boolean {
  return (
    original.id !== latest.id ||
    original.text !== latest.text ||
    original.kind !== latest.kind ||
    original.enabled !== latest.enabled ||
    !!original.archived !== !!latest.archived
  );
}

function normalize(text: string) {
  return text.normalize("NFC").toLowerCase().trim().replace(/\s+/gu, " ");
}

/** View only: never mutates the note collection, usage data, or persisted order. */
export function reviewMemory(
  notes: readonly MemoryNote[],
  usage: ProjectMemoryOverview["usage"],
  view: MemoryView,
): MemoryNote[] {
  const terms = normalize(view.search).split(" ").filter(Boolean);
  const visible = notes.filter((note) => {
    if (view.category !== "all" && note.kind !== view.category) return false;
    if (view.status !== "all" && memoryNoteStatus(note) !== view.status) return false;
    const recorded = (usage[note.id]?.retrievals ?? 0) > 0;
    if (view.usage === "recorded" && !recorded) return false;
    if (view.usage === "unrecorded" && recorded) return false;
    const text = normalize(note.text);
    return terms.every((term) => text.includes(term));
  });
  // Stable ties retain saved order. Unrecorded counts sort as zero, not proof
  // of disuse: older and local-model activity may not be recorded.
  return visible.sort((a, b) => {
    switch (view.order) {
      case "most":
        return (usage[b.id]?.retrievals ?? 0) - (usage[a.id]?.retrievals ?? 0);
      case "fewest":
        return (usage[a.id]?.retrievals ?? 0) - (usage[b.id]?.retrievals ?? 0);
      case "recent":
        return (usage[b.id]?.lastRetrievedAt ?? 0) - (usage[a.id]?.lastRetrievedAt ?? 0);
      default:
        return Number(!!a.archived) - Number(!!b.archived);
    }
  });
}
