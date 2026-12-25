import { openText, sealText } from "../security/at-rest.ts";
import type { Query } from "../jobs/retention.ts";
import { teamDefinition, type TeamDefinition, type SavedTeam } from "./project-team.ts";

type Scope = { userId: string; projectId: string };
type Version = { id: string; revision: number };
/** Teams one project keeps. */
export const MAX_TEAMS = 20;

export async function readTeams(query: Query, scope: Scope): Promise<SavedTeam[]> {
  const rows = await query(
    `select id,revision,definition from project_agent_teams where user_id=$1 and project_id=$2 order by updated_at desc,id`,
    [scope.userId, scope.projectId],
  );
  return rows.map((r) => ({
    id: String(r.id),
    revision: Number(r.revision),
    team: teamDefinition.parse(JSON.parse(openText(String(r.definition)))),
  }));
}
export async function writeTeam(
  query: Query,
  scope: Scope,
  team: TeamDefinition,
  version: Version | null,
) {
  const definition = sealText(JSON.stringify(teamDefinition.parse(team)));
  const id = version?.id ?? crypto.randomUUID();
  const args = [scope.userId, scope.projectId, id, definition];
  const rows = version
    ? await query(
        `update project_agent_teams set definition=$4,revision=revision+1,updated_at=now()
 where user_id=$1 and project_id=$2 and id=$3 and revision=$5 returning revision`,
        [...args, version.revision],
      )
    : await query(
        `insert into project_agent_teams(user_id,project_id,id,definition)
 select user_id,id,$3,$4 from user_projects where user_id=$1 and id=$2
 and (select count(*) from project_agent_teams where user_id=$1 and project_id=$2)<$5 returning revision`,
        [...args, MAX_TEAMS],
      );
  if (!rows.length) {
    if (!version && (await readTeams(query, scope)).length >= MAX_TEAMS)
      throw new Error(`This project has ${MAX_TEAMS} teams already. Delete one to save another.`);
    throw new Error("Project or team changed. Reload saved teams and try again.");
  }
  return { id, revision: Number(rows[0]!.revision) };
}
export async function removeTeam(query: Query, scope: Scope, version: Version) {
  const rows = await query(
    `delete from project_agent_teams where user_id=$1 and project_id=$2 and id=$3 and revision=$4 returning id`,
    [scope.userId, scope.projectId, version.id, version.revision],
  );
  if (!rows.length) throw new Error("Team changed. Reload saved teams and try again.");
  return { ok: true };
}
