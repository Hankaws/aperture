import { isSealed } from "../security/secret-box.ts";
import { openText, sealText } from "../security/at-rest.ts";
import type { AgentInput, AgentResult } from "../agent/types.ts";
import { restoreRedacted } from "../agent/unredact.ts";
import { withoutUnchanged, type ApartEdit } from "../workspace/edits.ts";
import { changesIn } from "../workspace/merge3.ts";
import type { ProposedEdit } from "../workspace/types.ts";
import type { Query } from "./retention.ts";
import { serverReceiptForProject } from "./memory-receipt.ts";

export function readJobMemoryReceipt(row: {
  status: string;
  kind: string;
  agent_id: string | null;
  project_id: string | null;
  result_memory_receipt: string | null;
}) {
  if (
    row.status !== "done" ||
    row.kind !== "composer" ||
    row.agent_id !== null ||
    !row.result_memory_receipt ||
    !isSealed(row.result_memory_receipt)
  )
    return undefined;
  try {
    return serverReceiptForProject(JSON.parse(openText(row.result_memory_receipt)), row.project_id);
  } catch {
    // An unreadable or legacy receipt cannot make the rest of the result unavailable.
    return undefined;
  }
}

/**
 * A job's edits as they are kept until it is opened: on the real text and without those that came back as they were
 * sent, like a reply's in the chat. One to a file with a change that waited holds that change too, and says so.
 */
export function jobEdits(
  edits: ProposedEdit[],
  { files, pendingEdits: sent = [] }: Pick<AgentInput, "files" | "pendingEdits">,
): ApartEdit[] {
  const texts = Object.fromEntries(files.map(({ path, content }) => [path, content]));
  const waited = new Map(sent.map((edit) => [edit.path, edit]));
  return withoutUnchanged(restoreRedacted(edits, texts, sent), sent).map((edit) => {
    const under = waited.get(edit.path);
    const changes = under && changesIn(edit.oldText, under.newText);
    return changes ? { ...edit, given: { id: under.id, changes } } : edit;
  });
}

/** Publish the result and receipt in one owner/project/attempt-scoped update.
 * A late completion from a stopped or retried job cannot publish a receipt.
 * The copy of the project it ran on goes with it: only a failed or stopped job is retried from that.
 */
export async function completeComposerJob(
  query: Query,
  claim: { id: string; userId: string; projectId: string | null; claimedAt: string },
  result: Extract<AgentResult, { ok: true }>,
): Promise<boolean> {
  const receipt = serverReceiptForProject(result.memoryReceipt, claim.projectId);
  const rows = await query(
    `update user_jobs
      set status='done', result_text=$5, result_edits=$6,
          result_memory_receipt=$7, payload=null, finished_at=now()
      where id=$1 and user_id=$2 and project_id is not distinct from $3
        and job_claimed_at=$4::timestamptz and status='running'
        and kind='composer' and agent_id is null
      returning id`,
    [
      claim.id,
      claim.userId,
      claim.projectId,
      claim.claimedAt,
      sealText(result.text),
      sealText(JSON.stringify(result.edits)),
      receipt ? sealText(JSON.stringify(receipt)) : null,
    ],
  );
  return rows.length > 0;
}
