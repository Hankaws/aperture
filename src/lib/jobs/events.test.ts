import assert from "node:assert/strict";
import test from "node:test";
import { recordJobEvent, type JobEvent } from "./events.ts";

test("records only the lifecycle event and scoped job identity", async () => {
  let statement = "";
  let params: unknown[] = [];
  const event: JobEvent = {
    jobId: "job_1",
    userId: "user_1",
    projectId: "prj_1",
    event: "started",
  };

  const recorded = await recordJobEvent(async (text, values) => {
    statement = text;
    params = values;
    return [{ id: "event_1" }];
  }, event);

  assert.equal(recorded, true);
  assert.match(statement, /insert into user_job_events/);
  assert.match(statement, /project_id is not distinct from \$4/);
  assert.deepEqual(params.slice(1), ["job_1", "user_1", "prj_1", "started"]);
  assert.equal(params.length, 5);
});

test("records null-project jobs without crossing into project history", async () => {
  let params: unknown[] = [];
  const recorded = await recordJobEvent(async (_text, values) => {
    params = values;
    return [{ id: "event_2" }];
  }, {
    jobId: "job_local",
    userId: "user_1",
    projectId: null,
    event: "queued",
  });

  assert.equal(recorded, true);
  assert.equal(params[3], null);
});

test("returns false when the job does not belong to the supplied owner and project", async () => {
  const recorded = await recordJobEvent(async () => [], {
    jobId: "job_other",
    userId: "user_1",
    projectId: "prj_1",
    event: "stopped",
  });

  assert.equal(recorded, false);
});
