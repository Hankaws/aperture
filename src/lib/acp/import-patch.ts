import { toast } from "sonner";
import { bringIn } from "@/lib/workspace/bring-in";
import { ownEditIds } from "@/lib/workspace/edits";
import { useWorkspace } from "@/lib/workspace/store";
import { basename } from "@/lib/utils";
import { parseUnifiedDiff } from "./patch";

/** Stages a pasted patch as a run of its own. False when it cannot be, with the reason said. */
export function importPatch(patch: string): boolean {
  const edits = parseUnifiedDiff(patch, useWorkspace.getState().files);
  if ("error" in edits) {
    toast.error(edits.error);
    return false;
  }
  const id = `a_patch_${Date.now()}`;
  const more = edits.length > 1 ? ` + ${edits.length - 1} more` : "";
  return bringIn(
    {
      id,
      content: "The patch you pasted is ready to review.",
      edits: ownEditIds(id)(edits),
      agentLabel: "Pasted patch",
      createdAt: Date.now(),
    },
    `Patch to ${basename(edits[0]!.path)}${more}`,
    `${edits.length} staged ${edits.length === 1 ? "diff" : "diffs"}`,
  );
}
