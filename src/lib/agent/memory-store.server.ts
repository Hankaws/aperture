import type { Query } from "../jobs/retention.ts";
import { openText, sealText } from "../security/at-rest.ts";
import { retrieveMemory } from "./memory-retrieval.ts";
import { memoryNotes, type ProjectMemory } from "./project-memory.ts";

type Owner = { userId: string; projectId: string };
export async function readMemory(query: Query, scope: Owner): Promise<ProjectMemory> {
  const [row] = await query(
    `select m.revision,m.sealed_notes from user_projects p
 left join project_agent_memory m on m.user_id=p.user_id and m.project_id=p.id
 where p.user_id=$1 and p.id=$2`,
    [scope.userId, scope.projectId],
  );
  if (!row) throw new Error("Project not found.");
  if (row.revision == null) return { revision: 0, notes: [] };
  return {
    revision: Number(row.revision),
    notes: memoryNotes.parse(JSON.parse(openText(String(row.sealed_notes)))),
  };
}

export async function writeMemory(
  query: Query,
  scope: Owner,
  next: ProjectMemory,
): Promise<ProjectMemory> {
  const notes = memoryNotes.parse(next.notes);
  const args = [scope.userId, scope.projectId, sealText(JSON.stringify(notes))];
  const rows =
    next.revision === 0
      ? await query(
          `insert into project_agent_memory(user_id,project_id,sealed_notes)
 select user_id,id,$3 from user_projects where user_id=$1 and id=$2
 on conflict do nothing returning revision`,
          args,
        )
      : await query(
          `update project_agent_memory set sealed_notes=$3,revision=revision+1,updated_at=now()
 where user_id=$1 and project_id=$2 and revision=$4 returning revision`,
          [...args, next.revision],
        );
  if (!rows.length)
    throw new Error("Project memory changed or is unavailable. Reload before saving.");
  return { revision: Number(rows[0]!.revision), notes };
}

export async function loadProjectContext(
  userId: string | undefined,
  projectId: string | undefined,
  mode: string,
  task = "",
) {
  if (!userId || !projectId || mode === "inline") return "";
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const memory = await readMemory((q, args) => sql.query(q, args), { userId, projectId });
  return retrieveMemory(memory.notes, task);
}
