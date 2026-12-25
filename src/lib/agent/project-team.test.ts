import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { captureTeam, restoreTeam, teamDefinition } from "./project-team.ts";
import { MAX_TEAMS, readTeams, writeTeam, removeTeam } from "./team-store.server.ts";
import type { Query } from "../jobs/retention.ts";
import type { WorkerSpec, CrewSeat } from "./crew.ts";
import type { PlanEntry } from "../workspace/types.ts";

const paths = ["src/data.ts", "src/view.ts"];
const plan: PlanEntry[] = paths.map((path, i) => ({
  id: String(i),
  status: "pending",
  content: "Change " + path,
}));
const workers: WorkerSpec[] = [
  {
    source: "hosted",
    label: "private label",
    files: [paths[0]!],
    steps: [{ id: "old", content: "private prompt", status: "pending" }],
  },
  { source: "openai", label: "UI", files: [paths[1]!], after: paths[0]!, steps: [] },
  { role: "review", source: "openai", label: "Review", files: paths, steps: [] },
];
const seats: CrewSeat[] = [
  { id: "hosted", kind: "model", source: "hosted", label: "Grok", ready: true, hint: "" },
  { id: "openai", kind: "model", source: "openai", label: "GPT", ready: true, hint: "" },
];
const team = captureTeam("My team", workers);
test("reusable assignments keep dependencies and use only the current plan", () => {
  assert.doesNotMatch(JSON.stringify(team), /private|steps|label/);
  const restored = restoreTeam(team, plan, paths, seats);
  assert.deepEqual(
    restored.map((w) => w.steps.map((s) => s.id)),
    [["0"], ["1"], []],
  );
  assert.equal(restored[1]?.after, paths[0]);
  assert.equal(restored[2]?.role, "review");
  assert.equal(restored[1]?.source, "openai");
  assert.throws(() => restoreTeam(team, plan, paths, seats.slice(0, 1)), /unavailable/);
  assert.throws(() => restoreTeam(team, plan, paths.slice(0, 1), seats), /missing/);
  assert.throws(
    () =>
      restoreTeam(
        team,
        [...plan, { id: "z", content: "Fix new.ts", status: "pending" }],
        [...paths, "new.ts"],
        seats,
      ),
    /builder for/,
  );
});
test("reject credentials, risky paths, circular teams and unowned dependencies", () => {
  for (const change of [
    { apiKey: "no" },
    { source: "local" },
    { files: [".env"] },
    { files: ["../file.ts"] },
    { files: [paths[1]] },
    { after: paths[1] },
    { after: "missing.ts" },
  ]) {
    assert.equal(
      teamDefinition.safeParse({
        ...team,
        members: [{ ...team.members[0], ...change }, ...team.members.slice(1)],
      }).success,
      false,
    );
  }
  assert.throws(() => captureTeam("x", workers.slice(2)));
  assert.throws(() => captureTeam("x", [...workers, workers[0]!]));
});
test("encrypted project teams isolate users, reject stale edits and cascade on deletion", async () => {
  const db = new PGlite();
  const query: Query = async (q, args) => (await db.query<Record<string, unknown>>(q, args)).rows;
  try {
    await db.exec(
      "create table user_projects(user_id text,id text,primary key(user_id,id)); insert into user_projects values('u','p'),('u','q'),('other','other-p')",
    );
    const migration = await readFile(
      new URL("../../../migrations/0036_project_agent_teams.sql", import.meta.url),
      "utf8",
    );
    await db.exec(migration);
    await db.exec(migration);
    const scope = { userId: "u", projectId: "p" };
    const first = await writeTeam(query, scope, team, null);
    assert.deepEqual(await readTeams(query, scope), [{ ...first, team }]);
    const [row] = await query("select definition from project_agent_teams", []);
    assert.doesNotMatch(String(row?.definition), /My team|src\/data|openai/);
    for (const wrong of [
      { userId: "other", projectId: "p" },
      { userId: "u", projectId: "q" },
    ]) {
      assert.deepEqual(await readTeams(query, wrong), []);
      await assert.rejects(writeTeam(query, wrong, team, first));
      await assert.rejects(removeTeam(query, wrong, first));
    }
    await assert.rejects(writeTeam(query, { userId: "other", projectId: "p" }, team, null));
    const next = await writeTeam(query, scope, { ...team, name: "New" }, first);
    assert.equal(next.revision, 2);
    await assert.rejects(writeTeam(query, scope, team, first));
    await assert.rejects(removeTeam(query, scope, first));
    await removeTeam(query, scope, next);
    assert.deepEqual(await readTeams(query, scope), []);
    // A project keeps a number of teams, each project its own; one of them can still be changed.
    for (let i = 1; i < MAX_TEAMS; i++) await writeTeam(query, scope, team, null);
    const last = await writeTeam(query, scope, team, null);
    await assert.rejects(writeTeam(query, scope, team, null), /has 20 teams already\. Delete one/);
    await writeTeam(query, { userId: "u", projectId: "q" }, team, null);
    const changed = await writeTeam(query, scope, { ...team, name: "Changed" }, last);
    await removeTeam(query, scope, changed);
    await writeTeam(query, scope, team, null);
    assert.equal((await readTeams(query, scope)).length, MAX_TEAMS);
    await db.exec("delete from user_projects where id='p'");
    assert.deepEqual(await readTeams(query, scope), []);
  } finally {
    await db.close();
  }
});
