/**
 * Signed-in checks of stopping work that costs money and of the limits on it,
 * against a site whose paid model is model-stand-in.mjs. What the model saw is
 * the evidence: a stop counts when it hangs up, a limit when no call is made.
 */
import assert from "node:assert/strict";
import { answer, keepWorking, refuse, callTool } from "./model-stand-in.mjs";
import {
  budgetForm,
  mode,
  openSettings,
  profile,
  signIn,
  switcher,
  waitFor,
} from "./smoke-projects.mjs";
import { savedDemo, TASK } from "./work-journey.mjs";

const KEY = "xai-not-a-real-key-0000";
// What one Grok run is estimated at, and what a step sets aside for its reply.
const RUN_CENTS = 8;
const REPLY_TOKENS = 1800;

export async function spendingJourney(browser, base, owner, { client, secret, model }) {
  const page = await profile(browser, base);
  await signIn(page, base, owner);
  const project = await savedDemo(page);
  const row = async (text) => (await client.query(text, [owner.id, project])).rows[0];
  const jobs = async () =>
    (
      await client.query(
        "select status from user_jobs where user_id=$1 and project_id=$2 order by created_at",
        [owner.id, project],
      )
    ).rows.map((job) => job.status);
  const latest = (status, why) =>
    waitFor(why, async () => assert.equal((await jobs()).at(-1), status));
  const spent = async () => {
    const today = await row(
      "select used_tokens::int as tokens, used_cents::int as cents from project_budgets where user_id=$1 and project_id=$2",
    );
    const { rows } = await client.query(
      "select session_cents::int as cents from user_settings where user_id=$1",
      [owner.id],
    );
    return { tokens: today.tokens, project: today.cents, session: rows[0].cents };
  };
  const costs = async (before, project_, session, why) => {
    await waitFor(
      why,
      async () => {
        const now = await spent();
        assert.deepEqual(
          [now.project - before.project, now.session - before.session],
          [project_, session],
        );
      },
      10_000,
    );
  };

  await page.goto(base + "/settings?tab=models", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Grok", exact: true }).click();
  await page.getByPlaceholder("xai-…").fill(KEY);
  await page.getByRole("button", { name: "Save key" }).click();
  await page.getByText(`Linked · ${KEY.slice(-4)}`).waitFor();

  const openEditor = async () => {
    await page.goto(base + "/app", { waitUntil: "load" });
    await waitFor("The project did not reopen", async () =>
      assert.equal(await switcher(page).inputValue(), project),
    );
  };
  const saveBudget = async (values) => {
    const section = await openSettings(page, base, project);
    const form = await budgetForm(section, project);
    for (const [label, value] of Object.entries(values)) await form.getByLabel(label).fill(value);
    await form.getByRole("button", { name: "Save budget", exact: true }).click();
    await page.getByText("Project budget saved", { exact: true }).waitFor();
  };

  const settings = await openSettings(page, base, project);
  const section = settings.getByRole("region", { name: "Recurring tasks" });
  await section.getByLabel("Task").fill(TASK);
  await section.getByLabel("First run (local time)").fill("2099-01-01T09:00");
  await section.getByLabel("Repeat").selectOption("10080");
  await section.getByRole("button", { name: "Schedule task" }).click();
  await section.getByText("Weekly · Waiting for project permissions").waitFor();
  await saveBudget({ "Concurrent background jobs": "1" });
  await openEditor();
  await mode(page).selectOption("autonomous");
  await waitFor("Autonomous mode was not saved", async () =>
    assert.equal(
      (await row("select aperture_autonomy_mode($1,$2,null::timestamptz) as mode")).mode,
      "autonomous",
    ),
  );
  const tick = async () => {
    const reply = await fetch(`${base}/api/schedules`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(60_000),
    });
    assert.equal(reply.status, 200);
    return (await reply.json()).queued;
  };
  /** Makes the task due and calls the scheduler. Returns how many jobs it started. */
  const run = async (...behaviour) => {
    model.will(...behaviour);
    model.calls.length = 0;
    await client.query(
      "update project_schedules set next_run=now() where user_id=$1 and project_id=$2",
      [owner.id, project],
    );
    return tick();
  };
  // Notifications can show the same text.
  const boardSays = async (text) => {
    await openEditor();
    await page.keyboard.press("Control+Shift+B");
    await page.getByRole("region", { name: "Done" }).getByText(text).waitFor();
  };
  const hungUp = (workers = 1) =>
    waitFor(
      "The model was left working after Stop",
      async () => {
        assert.equal(model.calls.length, workers);
        assert(model.calls.every((call) => call.hungUp));
      },
      10_000,
    );
  const working = (why, workers = 1) =>
    waitFor(why, async () => {
      assert.equal(model.calls.length, workers);
      assert(model.calls.every((call) => call.key === `Bearer ${KEY}` && !call.hungUp));
    });

  // A finished run, to learn what one step costs here.
  let before = await spent();
  assert.equal(await run(answer("Nothing to change.")), 1);
  await latest("done", "The paid job did not finish");
  await costs(before, RUN_CENTS, RUN_CENTS, "A finished job was not counted once");
  const step = (await spent()).tokens - before.tokens;

  // A running job, stopped from the jobs list.
  before = await spent();
  assert.equal(await run(keepWorking), 1);
  await working("The job did not reach the model");
  await openEditor();
  assert.equal((await jobs()).at(-1), "running");
  await page.getByRole("button", { name: "Stop job" }).click();
  await hungUp();
  await costs(before, RUN_CENTS, RUN_CENTS, "A stopped job's cost was not counted");
  assert.equal((await jobs()).at(-1), "stopped");
  assert.equal(model.calls.length, 1, "A stopped job called the model again");
  console.log("Stopping a running job hung up on the model at once, and its cost still counted.");

  // A key the provider turns away costs nothing.
  before = await spent();
  assert.equal(await run(refuse(401, "Incorrect API key provided")), 1);
  await latest("failed", "The refused job did not fail");
  assert.deepEqual(await spent(), before, "A refused call was charged");
  console.log("A call the provider refused cost nothing.");

  // The same Stop in the Composer, for a run someone is watching.
  await openEditor();
  before = await spent();
  model.will(keepWorking);
  model.calls.length = 0;
  const sent = page.waitForRequest(`${base}/api/agent`);
  await page.getByPlaceholder(/^Describe the change/).fill(TASK);
  await page.keyboard.press("Enter");
  await working("The Composer did not reach the model");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await hungUp();
  await costs(before, RUN_CENTS, RUN_CENTS, "A stopped send's cost was not counted");
  console.log("Stop in the Composer did the same.");
  const request = (await sent).postDataJSON();

  // The same request for a team of two: each worker that had started counts.
  before = await spent();
  model.will(keepWorking, keepWorking);
  model.calls.length = 0;
  const team = ["src/store.ts", "tests/store.test.ts"].map((path) => ({
    files: [path],
    steps: [],
    label: path,
    role: "build",
  }));
  await page.evaluate(
    (body) => {
      window.stopTeam = new AbortController();
      void fetch("/api/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: window.stopTeam.signal,
      }).catch(() => {});
    },
    { ...request, workers: team, phase: "build" },
  );
  await working("The team did not reach the model", 2);
  await page.evaluate(() => window.stopTeam.abort());
  await hungUp(2);
  await costs(before, 2 * RUN_CENTS, 2 * RUN_CENTS, "A stopped team was not counted per worker");
  console.log("Stopping a team of two stopped both workers and counted both.");

  // The session cap, reached only by runs that were stopped or finished above.
  await page.goto(base + "/settings?tab=limits", { waitUntil: "networkidle" });
  await page.getByText(/^This session: \d+ turns, \$0\.40 on your keys/).waitFor();
  await page.getByLabel("BYOK dollars").fill("0.25");
  await page.getByRole("button", { name: "Save cap" }).click();
  await page.getByText("Session cap saved").waitFor();
  assert.equal(await run(), 1);
  await latest("failed", "The session cap did not stop the job");
  assert.equal(model.calls.length, 0, "A job over the session cap called the model");
  await boardSays(/^Session cap reached \(\$0\.25 on your keys\)/);
  await page.goto(base + "/settings?tab=limits", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Reset session" }).click();
  await page.getByText("Session counters reset").waitFor();
  console.log("Stopped runs filled the session cap, and the next one never called the model.");

  // The daily token budget has room for one step of the job, and not for its second.
  before = await spent();
  await saveBudget({
    "Tokens per day": String(before.tokens + step + REPLY_TOKENS + Math.floor(step / 2)),
  });
  assert.equal(
    await run(callTool("read_file", { path: "src/store.ts" }), answer("Never asked for.")),
    1,
  );
  await latest("failed", "The token budget did not stop the job");
  assert.equal(model.calls.length, 1, "The job went on past its token budget");
  await costs(before, RUN_CENTS, RUN_CENTS, "A job stopped by its budget was not counted");
  await boardSays(/^Project budget cannot cover this step/);
  console.log("A daily token budget stopped a job between two steps, and said why.");

  // Spent exactly, the daily cost budget keeps the due task back until it is raised.
  const { project: cents } = await spent();
  await saveBudget({ "Tokens per day": "", "Estimated US cents per day": String(cents) });
  await page.getByText("Daily limit reached. New paid turns may be blocked.").waitFor();
  const already = await jobs();
  assert.equal(await run(answer("Nothing to change.")), 0, "A job started on a spent budget");
  assert.deepEqual(await jobs(), already);
  await saveBudget({ "Estimated US cents per day": String(cents + RUN_CENTS) });
  assert.equal(await tick(), 1, "The task was dropped instead of waiting");
  await latest("done", "The waiting task did not run after the budget was raised");
  assert.equal((await spent()).project, cents + RUN_CENTS);
  assert.equal(model.calls.length, 1);
  console.log("A spent daily cost budget kept the next task back until it was raised.");

  await page.context().close();
}
