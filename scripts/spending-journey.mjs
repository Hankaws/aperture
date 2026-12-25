/**
 * Signed-in checks of stopping work that costs money, of the limits on it, of a project's
 * second model and of another model in the bot's chat, and of what each run says it used,
 * against a site whose paid models are model-stand-in.mjs. What each model saw is the
 * evidence: a stop counts when it hangs up, a limit when no call is made, and code has only
 * gone to a provider the owner picked when no other was called.
 */
import assert from "node:assert/strict";
import { answer, callTool, keepWorking, refuse, told, USED } from "./model-stand-in.mjs";
import {
  budgetForm,
  compose,
  mode,
  openSettings,
  profile,
  signIn,
  switcher,
  waitFor,
} from "./smoke-projects.mjs";
import { savedDemo, TASK } from "./work-journey.mjs";

const KEY = "xai-not-a-real-key-0000";
const SECOND_KEY = "sk-not-a-real-key-1111";
// What one Grok run is estimated at, and one OpenAI run.
const RUN_CENTS = 8;
const SECOND_CENTS = 12;
// What a step sets aside for its reply.
const REPLY_TOKENS = 1800;

export async function spendingJourney(browser, base, owner, { client, secret, model, second }) {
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
  // Grok's first: the first key is the model from then on, and the one saved after it changes nothing.
  for (const [name, placeholder, key] of [
    ["Grok", "xai-…", KEY],
    ["GPT", "sk-…", SECOND_KEY],
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
    await page.getByPlaceholder(placeholder, { exact: true }).fill(key);
    await page.getByRole("button", { name: "Save key" }).click();
    await page.getByText(`Linked · ${key.slice(-4)}`).waitFor();
  }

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
    second.calls.length = 0;
    await client.query(
      "update project_schedules set next_run=now() where user_id=$1 and project_id=$2",
      [owner.id, project],
    );
    return tick();
  };
  // Notifications can show the same text.
  const done = page.getByRole("region", { name: "Done" });
  const boardSays = async (text) => {
    await openEditor();
    await page.keyboard.press("Control+Shift+B");
    await done.getByText(text).waitFor();
  };
  /** The figures on the card with this text, once the board is open. */
  const cardSays = (text, figures) =>
    done
      .getByRole("listitem")
      .filter({ has: page.getByText(text) })
      .getByText(figures)
      .waitFor();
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
  const send = () => compose(page, TASK);
  await send();
  await working("The Composer did not reach the model");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await hungUp();
  await costs(before, RUN_CENTS, RUN_CENTS, "A stopped send's cost was not counted");
  console.log("Stop in the Composer did the same.");
  const request = (await sent).postDataJSON();

  // One that fails halfway has used its first step.
  before = await spent();
  model.will(
    told(callTool("read_file", { path: "src/store.ts" })),
    refuse(401, "Incorrect API key provided"),
  );
  await send();
  await costs(before, RUN_CENTS, RUN_CENTS, "A send that failed halfway was not counted");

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
  const saveCap = async (dollars) => {
    await page.goto(base + "/settings?tab=limits", { waitUntil: "networkidle" });
    await page.getByLabel("BYOK dollars").fill(dollars);
    await page.getByRole("button", { name: "Save cap" }).click();
    await page.getByText("Session cap saved").waitFor();
  };
  await saveCap("0.25");
  await page.getByText(/^This session: \d+ turns, \$0\.48 on your keys/).waitFor();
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
    await run(told(callTool("read_file", { path: "src/store.ts" })), answer("Never asked for.")),
    1,
  );
  await latest("failed", "The token budget did not stop the job");
  assert.equal(model.calls.length, 1, "The job went on past its token budget");
  await costs(before, RUN_CENTS, RUN_CENTS, "A job stopped by its budget was not counted");
  assert.equal((await spent()).tokens - before.tokens, USED.total_tokens);
  const overBudget = /^Project budget cannot cover this step/;
  await boardSays(overBudget);
  console.log("A daily token budget stopped a job between two steps, and said why.");

  await cardSays(overBudget, "grok-4.5 · 9.2K tokens · about $0.02");
  await cardSays(/Incorrect API key provided/, "grok-4.5 · no tokens used");
  await cardSays("Stopped", "grok-4.5 · tokens and cost not reported");
  console.log("Failed and stopped jobs said what they had used, after a reload.");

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

  // OpenAI has a key on the account all along. That does not make it this project's.
  await saveBudget({ "Estimated US cents per day": "" });
  const broke = refuse(402, "Your account has no credit left");
  const stops = async (why) => {
    before = await spent();
    assert.equal(await run(broke), 1);
    await latest("failed", why);
    assert.equal(model.calls.length, 1, "A call that cannot be paid was sent again");
    assert.equal(second.calls.length, 0, "Code went to a provider the owner did not pick");
    assert.deepEqual(await spent(), before);
  };
  await stops("The job went on without a second model");
  await boardSays(/no credit left/);

  const saveSecond = async (from, to, said) => {
    const region = (await openSettings(page, base, project)).getByRole("region", {
      name: "Second model",
    });
    const select = region.getByLabel("When the picked model cannot answer");
    assert.equal(await select.inputValue(), from);
    await select.selectOption(to);
    await region.getByRole("button", { name: "Save second model" }).click();
    await page.getByText(said, { exact: true }).waitFor();
  };
  await saveSecond("", "openai", "Second model saved");
  // The session has room for one more Grok run, not for one by OpenAI.
  await stops("The second model went over the session cap");
  await boardSays(/second model could not take over\. Session cap reached/);
  await saveCap("5");
  const went = "went on with this run. Your code was sent to OpenAI GPT too.";
  before = await spent();
  second.will(told(answer("Nothing to change.")));
  assert.equal(await run(broke), 1);
  await latest("done", "The second model did not go on with the job");
  assert.deepEqual(
    second.calls.map((call) => [call.key, call.body.includes(TASK)]),
    [[`Bearer ${SECOND_KEY}`, true]],
  );
  await costs(before, SECOND_CENTS, SECOND_CENTS, "Only the model that answered should count");
  await openEditor();
  await page.keyboard.press("Control+Shift+B");
  await done.getByRole("button", { name: "Open", exact: true }).first().click();
  await page.getByText(went).waitFor();

  // In the middle of a run someone is watching: it goes on from what the first model did.
  before = await spent();
  model.will(told(callTool("read_file", { path: "src/store.ts" })), broke);
  second.will(told(callTool("set_plan", { entries: [{ content: "Show every task" }] })));
  second.calls.length = 0;
  await send();
  await waitFor("The run did not say who went on with it", async () =>
    assert.equal(await page.getByText(went).count(), 2),
  );
  assert.equal(second.calls.length, 1);
  assert.deepEqual(
    JSON.parse(second.calls[0].body)
      .messages.slice(-2)
      .map((message) => message.role),
    ["assistant", "tool"],
  );
  const both = RUN_CENTS + SECOND_CENTS;
  await costs(before, both, both, "A run by two models was not counted once for each");
  console.log("The second model the owner picked went on with a run, and both said so.");

  // Every reply above, in order: stopped, failed, a finished job that was opened, finished.
  await openEditor();
  const figures = page.locator("[data-message-id] [data-run-figures]");
  await waitFor("The replies do not say what their runs used", async () =>
    assert.deepEqual(
      (await figures.locator("summary").allInnerTexts()).map((text) =>
        text.replace(/^This run used:\s*| · [\d.]+s$/g, ""),
      ),
      [
        "grok-4.5 · tokens and cost not reported",
        "grok-4.5 · 9.2K tokens · about $0.02",
        "grok-4.5 + gpt-6-sol · 9.2K tokens · about $0.02",
        "grok-4.5 + gpt-6-sol · 18.4K tokens · about $0.04",
      ],
    ),
  );
  await figures.last().locator("summary").click();
  await figures.last().getByText("9,000 tokens").first().waitFor();
  await figures.last().getByText("gpt-6-sol · OpenAI GPT").waitFor();
  console.log("So did the replies in Composer, for each model.");

  // What the first provider turned down is not shown to another.
  assert.equal(await run(refuse(400, "This request breaks our rules")), 1);
  await latest("failed", "The job went on after its request was turned down");
  assert.equal(second.calls.length, 0, "A request one provider turned down went to another");
  await saveSecond("openai", "", "Second model removed");
  await stops("The job went on with a second model that was taken away");
  console.log("Without one, or once it was taken away, no other provider was called.");

  await otherModelInChat(page, base, { model, second });
  await page.context().close();
}

/** The bot's chat, on an account that chose Grok and has an OpenAI key as well. */
export async function otherModelInChat(page, base, { model, second }) {
  await page.goto(base + "/chat", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /^Start chatting with/ }).click();
  const chat = page.getByRole("region", { name: /^Private chat with/ });
  const ask = async (question, ...behaviour) => {
    model.will(...behaviour);
    model.calls.length = 0;
    second.calls.length = 0;
    // The words of an answer show while it is still being written, and Enter waits for its end.
    await chat.getByRole("button", { name: "Stop the answer" }).waitFor({ state: "hidden" });
    await chat.getByRole("textbox", { name: /^Message to/ }).fill(question);
    await page.keyboard.press("Enter");
  };
  const askGpt = chat.getByRole("button", { name: "Ask GPT this time" });
  const question = "Which hat suits a Tuesday?";
  const busy = refuse(503, "The model is overloaded");

  await ask(question, busy);
  await askGpt.waitFor();
  await chat.getByText("Asking GPT sends this chat to OpenAI GPT, on the key you saved.").waitFor();
  assert.deepEqual([model.calls.length, second.calls.length], [1, 0], "The chat went elsewhere");
  // Busy as well, and there is no third key: the chat has nobody left to offer.
  second.will(refuse(503, "OpenAI is overloaded"));
  await askGpt.click();
  await chat.getByText(/OpenAI is overloaded/).waitFor();
  assert.equal(await askGpt.count(), 0);
  assert.deepEqual([model.calls.length, second.calls.length], [1, 1]);

  await ask(question, busy);
  second.will(answer("A straw one."));
  await askGpt.click();
  await chat.getByText("Grok could not answer, so this is from GPT.").waitFor();
  await chat.getByText("A straw one.").waitFor();
  assert.deepEqual(
    second.calls.map((call) => [call.key, call.body.includes(question)]),
    [[`Bearer ${SECOND_KEY}`, true]],
  );
  // The answer took the place of the error, and the press was for that answer only.
  assert.equal(await chat.getByText(/The model is overloaded/).count(), 0);
  await ask("And on a Wednesday?", answer("The same one."));
  await chat.getByText("The same one.").waitFor();
  assert.deepEqual([model.calls.length, second.calls.length], [1, 0]);

  // A wrong key is something to put right, not to work around.
  await ask("And on a Thursday?", refuse(401, "Incorrect API key provided"));
  await chat.getByText(/Incorrect API key provided/).waitFor();
  assert.equal(await askGpt.count(), 0);
  assert.equal(second.calls.length, 0);
  console.log(
    "The bot's chat offered the other model, and sent it nothing before it was asked for.",
  );
}
