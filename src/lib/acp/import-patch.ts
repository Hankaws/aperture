import { toast } from "sonner";
import { bringIn } from "@/lib/workspace/bring-in";
import { ownEditIds } from "@/lib/workspace/edits";
import { useWorkspace } from "@/lib/workspace/store";
import { parseUnifiedDiff } from "./patch";

/** Stages a pasted patch as a run of its own. False when it cannot be, with the reason said. */
export function importPatch(patch: string): boolean {
  const edits = parseUnifiedDiff(patch, useWorkspace.getState().files);
  if ("error" in edits) {
    toast.error(edits.error);
    return false;
  }
  const id = `a_patch_${Date.now()}`;
  return bringIn(
    {
      id,
      content: "Imported a patch into the same diff UI.",
      edits: ownEditIds(id)(edits),
      agentLabel: "ACP patch",
      createdAt: Date.now(),
    },
    "Imported patch",
    `${edits.length} staged ${edits.length === 1 ? "diff" : "diffs"}`,
  );
}
