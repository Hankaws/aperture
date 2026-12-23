/**
 * A server killed halfway through a paid job, and a second server that finishes it, in
 * the built app on a real PostgreSQL database. What the model was asked is the evidence:
 * no finished step may reach it twice. The paid model is a stand-in on loopback, so
 * nothing is spent. Build first.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { callTool, keepWorking, refuse, startModelStandIn } from "./model-stand-in.mjs";
import { admin, cleanUp, database, SCHEDULE_SECRET, serve } from "./rehearsal.mjs";
import { waitFor } from "./smoke-projects.mjs";

const KEY = "xai-not-a-real-key-0000";
const SECOND_KEY = "sk-not-a-real-key-1111";
// What one Grok run is estimated at, and one OpenAI run.
const RUN_CENTS = 8;
const SECOND_CENTS = 12;
const FILES = { "src/a.ts": "export const limit = 9;\n" };
const read = callTool("read_file", { path: "src/a.ts" });
const change = callTool("propose_edit", {
  path: "src/a.ts",
  search: "limit = 9",
  replace: "limit = 10",
  description: "Raise the limit",
  confidence: 0.95,
});

const model = await startModelStandIn();
const other = await startModelStandIn();
const servers = [];
let client;
try {
  const url = await database("handover");
  const secrets = {
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    APERTURE_SECRETS_KEY: randomBytes(32).toString("hex"),
  };
  const start = async (port) => {
    const server = await serve(port, url, {
      ...secrets,
      APERTURE_MODEL: "",
      APERTURE_TEST_MODEL_URL: model.url,
      APERTURE_TEST_SECOND_MODEL_URL: other.url,
      NODE_OPTIONS: `--import ${new URL("model-stand-in.mjs", import.meta.url)}`,
    });
    servers.push(server);
    return server;
  };
  const first = await start(8164);
  const second = await start(8165);
  client = new pg.Client({ connectionString: url.href });
  await client.connect();
  const rows = async (text, params) => (await client.query(text, params)).rows;

  // The key is stored as someone would have saved it before keys were sealed.
  await rows(
    `insert into "user"("id","name","email","emailVerified") values ('ann','ann','ann@example.test',true)`,
  );
  await rows("insert into user_settings(user_id,plan,grok_key) values ('ann','team',$1)", [KEY]);
  await rows("insert into user_projects(id,user_id,name) values ('prj_ann','ann','P')");
  await rows(
    "insert into project_workspaces(project_id,user_id,files) values ('prj_ann','ann',$1)",
    [JSON.stringify(FILES)],
  );
  await rows(
    "insert into project_autonomy_policies(user_id,project_id,mode) values ('ann','prj_ann','autonomous')",
  );
  await rows("insert into project_budgets(user_id,project_id) values ('ann','prj_ann')");
  await rows(
    "insert into project_schedules(id,user_id,project_id,instruction,every_minutes,next_run) values ('s','ann','prj_ann','Raise the limit to 10',15,now())",
  );

  const tick = async (server) => {
    const reply = await fetch(`${server.at}/api/schedules`, {
      method: "POST",
      headers: { authorization: `Bearer ${SCHEDULE_SECRET}` },
      signal: AbortSignal.timeout(20_000),
    });
    assert.equal(reply.status, 200);
    return reply.json();
  };
  const job = async () => (await rows("select * from user_jobs order by created_at desc"))[0];
  const steps = async () => (await rows("select step from user_job_steps")).map((row) => row.step);

  model.will(read, keepWorking);
  assert.equal((await tick(first)).queued, 1);
  await waitFor("The job did not reach its second step", async () =>
    assert.equal(model.calls.length, 2),
  );
  assert((await steps()).includes("model#1"), "The finished step was not saved");
  first.kill();
  await waitFor("The killed server is still talking to the model", async () =>
    assert(model.calls[1].hungUp),
  );

  // Not yet: it could be a slow server.
  assert.equal((await tick(second)).continued, 0);
  assert.equal((await job()).status, "running");
  const aMinutePasses = () =>
    rows(
      "update user_jobs set job_seen_at=job_seen_at-interval '61 seconds', job_claimed_at=job_claimed_at-interval '61 seconds'",
    );
  await aMinutePasses();
  model.will(change);
  const ticks = await Promise.all([tick(second), tick(second)]);
  assert.equal(ticks[0].continued + ticks[1].continued, 1, "The job was taken over twice");
  await waitFor("The second server did not finish the job", async () =>
    assert.equal((await job()).status, "done"),
  );

  assert.equal(model.calls.length, 3, "A finished step was asked for again");
  const asked = (standIn) => standIn.calls.map((call) => JSON.parse(call.body).messages);
  const [, cutOff, again] = asked(model);
  assert.deepEqual(again, cutOff, "The second server went on from somewhere else");
  assert(again.some((message) => message.role === "tool" && /limit = 9/.test(message.content)));
  const done = await job();
  assert.equal(done.recoveries, 1);
  assert(done.result_edits && !done.result_edits.includes("limit"), "The result is not sealed");
  assert.deepEqual(await steps(), []);
  const costs = async (cents) => {
    const [account] = await rows("select session_cents::int as cents from user_settings");
    const [budget] = await rows("select used_cents::int as cents from project_budgets");
    assert.deepEqual([account.cents, budget.cents], [cents, cents]);
  };
  await costs(RUN_CENTS);
  assert.deepEqual(
    (await rows("select event from user_job_events order by id")).map((row) => row.event),
    ["queued", "started", "resumed", "started", "completed"],
  );
  console.log(
    "A second server finished a killed server's job, and paid for no finished step twice.",
  );

  // The same with two models: Grok runs out of credit after one step, and the project's
  // second model is on its second when the server dies.
  const third = await start(8166);
  await rows("update user_settings set openai_key=$1", [SECOND_KEY]);
  await rows(
    "insert into project_second_models(user_id,project_id,source) values ('ann','prj_ann','openai')",
  );
  await rows("update project_schedules set next_run=now()");
  model.calls.length = 0;
  const broke = refuse(402, "Your account has no credit left");
  model.will(read, broke, broke);
  other.will(read, keepWorking);
  assert.equal((await tick(second)).queued, 1);
  await waitFor("The second model did not reach its second step", async () =>
    assert.equal(other.calls.length, 2),
  );
  await costs(RUN_CENTS + RUN_CENTS + SECOND_CENTS);
  second.kill();
  await waitFor("The killed server is still talking to the second model", async () =>
    assert(other.calls[1].hungUp),
  );
  await aMinutePasses();
  other.will(change);
  assert.equal((await tick(third)).continued, 1);
  await waitFor("The third server did not finish the job", async () =>
    assert.equal((await job()).status, "done"),
  );
  // It asks Grok first, as any server would, and Grok still cannot be paid.
  assert.deepEqual([model.calls.length, other.calls.length], [3, 3]);
  const [, cut, anew] = asked(other);
  assert.deepEqual(anew, cut, "The third server went on from somewhere else");
  await costs(RUN_CENTS + RUN_CENTS + SECOND_CENTS);
  console.log("The same for a job that a second model had taken over: each was counted once.");
} catch (error) {
  for (const server of servers) console.error(server.log());
  throw error;
} finally {
  await client?.end();
  model.close();
  other.close();
  await cleanUp();
  await admin.end();
}
