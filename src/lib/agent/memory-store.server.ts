import type { Query } from "../jobs/retention.ts";
import { openText, sealText } from "../security/at-rest.ts";
import { prepareMemoryContext } from "./memory-receipt.ts";
import type { MemoryTask } from "./memory-retrieval.ts";
import {
  memoryNotes,
  savedNotes,
  type MemoryNote,
  type ProjectMemory,
  type ProjectMemoryOverview,
} from "./project-memory.ts";

type Owner = { userId: string; projectId: string };
/** Only expose statistics for notes that still exist. These values are never model context. */
function readUsage(raw: unknown, notes: MemoryNote[]): ProjectMemoryOverview["usage"] {
  const usage: ProjectMemoryOverview["usage"] = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return usage;
  for (const note of notes) {
    const value = (raw as Record<string, unknown>)[note.id];
    if (!value || typeof value !== "object") continue;
    const { retrievals, lastRetrievedAt } = value as Record<string, unknown>;
    if (
      typeof retrievals === "number" &&
      Number.isSafeInteger(retrievals) &&
      retrievals > 0 &&
      retrievals <= 2147483647 &&
      typeof lastRetrievedAt === "number" &&
      Number.isSafeInteger(lastRetrievedAt) &&
      lastRetrievedAt > 0 &&
      lastRetrievedAt <= 8640000000000000
    ) {
      usage[note.id] = { retrievals, lastRetrievedAt };
    }
  }
  return usage;
}

export async function readMemory(query: Query, scope: Owner): Promise<ProjectMemoryOverview> {
  const [row] = await query(
    `select m.revision,m.sealed_notes,m.retrieval_stats from user_projects p
 left join project_agent_memory m on m.user_id=p.user_id and m.project_id=p.id
 where p.user_id=$1 and p.id=$2`,
    [scope.userId, scope.projectId],
  );
  if (!row) throw new Error("Project not found.");
  if (row.revision == null) return { revision: 0, notes: [], usage: {} };
  const notes = savedNotes.parse(JSON.parse(openText(String(row.sealed_notes))));
  return { revision: Number(row.revision), notes, usage: readUsage(row.retrieval_stats, notes) };
}

export async function writeMemory(
  query: Query,
  scope: Owner,
  next: ProjectMemory,
): Promise<ProjectMemoryOverview> {
  const notes = memoryNotes.parse(next.notes);
  const args = [scope.userId, scope.projectId, sealText(JSON.stringify(notes))];
  const rows =
    next.revision === 0
      ? await query(
          `insert into project_agent_memory(user_id,project_id,sealed_notes)
 select user_id,id,$3 from user_projects where user_id=$1 and id=$2
 on conflict do nothing returning revision,retrieval_stats`,
          args,
        )
      : await query(
          `update project_agent_memory
 set sealed_notes=$3,revision=revision+1,updated_at=now(),
     retrieval_stats=(select coalesce(jsonb_object_agg(key,value),'{}'::jsonb)
                      from jsonb_each(retrieval_stats) where key=any($5::text[]))
 where user_id=$1 and project_id=$2 and revision=$4 returning revision,retrieval_stats`,
          [...args, next.revision, notes.map((note) => note.id)],
        );
  if (!rows.length)
    throw new Error("Project memory changed or is unavailable. Reload before saving.");
  return {
    revision: Number(rows[0]!.revision),
    notes,
    usage: readUsage(rows[0]!.retrieval_stats, notes),
  };
}

/** Count the notes actually selected for a server context load, not model
 * attention or successful completion. A revision check prevents a stale load
 * from restoring analytics for a removed note. The edit revision is unchanged.
 */
export async function retrieveProjectMemorySnapshot(query: Query, scope: Owner, task: MemoryTask) {
  const memory = await readMemory(query, scope);
  const snapshot = prepareMemoryContext(memory, scope.projectId, task, "server");
  const noteIds = snapshot.receipt.entries.map((entry) => entry.id);
  if (noteIds.length) {
    try {
      await query(
        `update project_agent_memory set retrieval_stats=retrieval_stats || (
           select jsonb_object_agg(id,jsonb_build_object(
             'retrievals',least(2147483647,coalesce((retrieval_stats->id->>'retrievals')::bigint,0)+1),
             'lastRetrievedAt',greatest(coalesce((retrieval_stats->id->>'lastRetrievedAt')::bigint,0),
                                        (extract(epoch from statement_timestamp())*1000)::bigint)
           )) from unnest($3::text[]) as selected(id)
         ) where user_id=$1 and project_id=$2 and revision=$4`,
        [scope.userId, scope.projectId, noteIds, memory.revision],
      );
    } catch {
      // Analytics are best effort: failure must not block the context load.
      console.warn("[memory] Could not record project memory retrieval statistics.");
    }
  }
  return snapshot;
}

export async function retrieveProjectMemory(query: Query, scope: Owner, task: MemoryTask) {
  return (await retrieveProjectMemorySnapshot(query, scope, task)).context;
}

export async function loadProjectMemorySnapshot(
  userId: string | undefined,
  projectId: string | undefined,
  mode: string,
  task: MemoryTask = "",
) {
  if (!userId || !projectId || mode === "inline") return undefined;
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  return retrieveProjectMemorySnapshot(
    (q, args) => sql.query(q, args),
    { userId, projectId },
    task,
  );
}

export async function loadProjectContext(
  userId: string | undefined,
  projectId: string | undefined,
  mode: string,
  task: MemoryTask = "",
) {
  return (await loadProjectMemorySnapshot(userId, projectId, mode, task))?.context ?? "";
}
