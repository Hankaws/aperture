import { toast } from "sonner";
import { useWorkspace } from "./store";

type Opts = {
  /** What to say once it is done: `Undid “…”` unless given. Null says nothing, where the editor shows it. */
  said?: string | null;
  then?: () => void;
};

function names(paths: string[]): string {
  return paths.length > 2 ? `${paths.length} files` : paths.join(" and ");
}

/** What stays although a change was taken back, as a toast's second line. */
export function newerStays(newer: string[]): string | undefined {
  return newer.length > 0 ? `Newer changes to ${names(newer)} stay.` : undefined;
}

/**
 * Takes a change back, from any Undo button. Where something newer is in the way nothing
 * is undone yet: the toast names it, and its button undoes with exactly that lost
 * (`agreed`). Changed again since the toast was shown, it asks once more.
 */
export function undoChange(id: string | undefined, opts: Opts = {}, agreed?: string): void {
  const undone = id ? useWorkspace.getState().undoCheckpoint(id, agreed) : null;
  if (!undone) {
    toast.info("Nothing left to undo.");
    return;
  }
  if (!undone.ok) {
    toast.warning(`“${undone.label}” is not undone yet.`, {
      description: undone.inTheWay,
      duration: 12_000,
      action: { label: "Undo anyway", onClick: () => undoChange(id, opts, undone.inTheWay) },
    });
    return;
  }
  opts.then?.();
  const { said = `Undid “${undone.label}”` } = opts;
  if (said) toast.success(said, { description: newerStays(undone.newer) });
}
