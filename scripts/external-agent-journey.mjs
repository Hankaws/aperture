/**
 * Signed-in checks of an agent on someone else's server, played by
 * agent-stand-in.mjs. What it was sent, and whether it was told to stop, is the evidence.
 */
import assert from "node:assert/strict";
import { edits, fails, keepsWorking, says, SESSION, waits } from "./agent-stand-in.mjs";
import {
  budgetForm,
  editor,
  mode,
  openSettings,
  profile,
  settings,
  signIn,
  switcher,
  waitFor,
} from "./smoke-projects.mjs";
import { sessionCookie } from "./staging-target.mjs";
import { savedDemo, TASK } from "./work-journey.mjs";

const NAME = "Rehearsal bridge";
// As long as a signed token is. A cut one would never be let in.
const TOKEN = `not-a-real-token-${"0123456789".repeat(150)}`;
const LINE = /return tasks\.slice\(.*\);/;
const FIXED = "return tasks.slice(start, start + pageSize); // by the bridge";

export async function externalAgentJourney(browser, base, [owner, stranger], { client, agent }) {
  const page = await profile(browser, base);
  page.setDefaultTimeout(15_000);
  page.on("dialog", (dialog) => dialog.type() === "confirm" && dialog.accept());
  await signIn(page, base, owner);
  const project = await savedDemo(page);
  const job = async () =>
    (
      await client.query(
        `select count(*) over ()::int as n, status from user_jobs
         where user_id=$1 and project_id=$2 order by created_at desc limit 1`,
        [owner.id, project],
      )
    ).rows[0];
  const latest = (status, why, wait) =>
    waitFor(why, async () => assert.equal((await job())?.status, status), wait);
  const asked = () => agent.calls.map((call) => call.method);
  const PROTOCOL = ["initialize", "session/new", "session/prompt"];

  // Settings: an address inside the host's own network is refused, a real one is kept.
  await page.goto(base + "/settings?tab=agents", { waitUntil: "networkidle" });
  const add = async (endpoint) => {
    await page.getByPlaceholder("Name", { exact: true }).fill(NAME);
    await page.getByPlaceholder("https://bridge.example/acp").fill(endpoint);
    await page.getByPlaceholder("Bearer token (optional)").fill(TOKEN);
    await page.getByRole("button", { name: "Add bridge" }).click();
  };
  await add("http://169.254.169.254/latest/meta-data");
  await page.getByText("That address is not allowed.").first().waitFor();
  await add(agent.url);
  await page.getByText("Bridge connected").waitFor();
  const saved = await client.query("select id, token_enc from user_agents where user_id=$1", [
    owner.id,
  ]);
  assert.equal(saved.rows.length, 1);
  const [{ id: agentId, token_enc: sealed }] = saved.rows;
  assert(!sealed.includes("not-a-real-token"), "The agent's token is stored as it was typed");
  assert.equal(agent.calls.length, 0, "Saving an agent called it");

  const openEditor = async () => {
    await page.goto(base + "/app", { waitUntil: "load" });
    await waitFor("The project did not reopen", async () =>
      assert.equal(await switcher(page).inputValue(), project),
    );
  };
  const pick = () =>
    page
      .locator("select")
      .filter({ has: page.locator(`option[value="acp:${agentId}"]`) })
      .selectOption(`acp:${agentId}`);
  const send = async (keys) => {
    await page.getByPlaceholder(/^Describe the change/).fill(TASK);
    await page.keyboard.press(keys);
  };
  const fix = ({ files }) => {
    const store = files.find((file) => file.path === "src/store.ts").content;
    return [
      says("Fixed the page size."),
      waits,
      edits("/src/store.ts", store.match(LINE)[0], FIXED),
    ];
  };
  const working = (why) =>
    waitFor(why, async () => {
      assert.deepEqual(asked(), PROTOCOL);
      assert(!agent.calls[2].hungUp);
    });
  const stopped = () =>
    waitFor(
      "The agent was left working after Stop",
      async () => {
        assert(agent.calls[2].hungUp);
        assert.deepEqual(asked(), [...PROTOCOL, "session/cancel"]);
        assert.equal(agent.calls[3].params.sessionId, SESSION);
      },
      10_000,
    );

  // In the Composer: a change of one line stays one line when it is applied.
  await openEditor();
  await pick();
  agent.will(fix);
  const sent = page.waitForRequest(`${base}/api/agent`);
  await send("Enter");
  await page.getByText("Fixed the page size.").first().waitFor();
  // The agent is still at work: its words are here, and nothing is offered yet.
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
  assert.equal(await page.getByText("Staged 1 file").count(), 0);
  assert(!agent.calls[2].hungUp);
  agent.goOn();
  await page.getByText("Staged 1 file").first().waitFor();
  const request = (await sent).postDataJSON();
  assert.deepEqual(asked(), PROTOCOL);
  assert(
    agent.calls.every((call) => call.key === `Bearer ${TOKEN}`),
    "The token was changed",
  );
  await page.getByRole("button", { name: "Apply", exact: true }).click({ timeout: 60_000 });
  await page
    .locator(".file-tree")
    .getByRole("button", { name: /^store\.ts/ })
    .click();
  await waitFor("The agent's change was not applied to its line alone", async () => {
    const text = await editor(page).innerText();
    assert(text.includes(FIXED));
    assert(text.includes("export function countTasks()"), "The rest of the file is gone");
  });
  console.log("An outside agent's words showed while it was still working.");
  console.log("An outside agent's one-line change was applied, and the rest of the file stayed.");

  // A job goes on from the change that waits. Opened, the two are one change, and Apply writes both.
  const NOTED = `${FIXED} Was one too far.`;
  const COUNT = "export function countTasks()";
  const LIMIT = "export const MOST_TASKS = 100;";
  agent.will([says("Said why."), edits("/src/store.ts", FIXED, NOTED)]);
  await send("Enter");
  await page.getByText("Said why.").first().waitFor();
  const apply = page.getByRole("button", { name: "Apply", exact: true });
  await apply.waitFor();
  await mode(page).selectOption("autonomous");
  agent.will([
    says("Set a limit."),
    edits(
      "/src/store.ts",
      `${NOTED}\n}\n\n${COUNT}`,
      `${NOTED} And ran on.\n}\n\n${LIMIT}\n${COUNT}`,
    ),
  ]);
  await send("Control+Shift+Enter");
  await latest("done", "The job did not finish");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByText("Set a limit.").first().waitFor();
  await apply.click({ timeout: 60_000 });
  await waitFor("A finished job was not applied with the change that waited", async () => {
    const lines = await editor(page).locator(".cm-line").allInnerTexts();
    for (const line of [`${NOTED} And ran on.`, LIMIT])
      assert(
        lines.some((text) => text.includes(line)),
        `The file has no "${line}"`,
      );
  });
  console.log("A finished job opened beside a waiting change, and both were applied.");

  // Stop reaches the agent, in the Composer and for a job.
  agent.will(keepsWorking);
  await send("Enter");
  await working("The Composer did not reach the agent");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await stopped();
  agent.will(keepsWorking);
  await send("Control+Shift+Enter");
  await working("The job did not reach the agent");
  await latest("running", "The job is not running");
  await page.getByRole("button", { name: "Stop job" }).click();
  await stopped();
  assert.equal((await job()).status, "stopped");
  console.log("Stop told the agent to stop, in the Composer and for a background job.");

  // An agent's own error fails the job, in its words, and the task is sent once.
  agent.will(fails("Out of credit"));
  await send("Control+Shift+Enter");
  await latest("failed", "The agent's error did not fail the job");
  assert.deepEqual(asked(), PROTOCOL, "The task was sent again after an error");
  await page.keyboard.press("Control+Shift+B");
  await page
    .getByRole("region", { name: "Done" })
    .getByText(`${NAME} stopped with an error: Out of credit`)
    .waitFor();
  await openEditor();
  console.log("An agent's error failed the job in its own words, and was not tried again.");

  // Someone else cannot use this agent, or its key, by naming it.
  agent.will();
  const run = async (who, body) => {
    const reply = await fetch(`${base}/api/agent`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: base,
        cookie: await sessionCookie({ base, headers: {} }, who),
      },
      body: JSON.stringify(body),
    });
    return { status: reply.status, text: await reply.text() };
  };
  const theirs = await run(stranger, { instruction: TASK, mode: "composer", files: [], agentId });
  assert.match(theirs.text, /Agent not found\./);
  assert.equal(agent.calls.length, 0, "A stranger's run reached the agent");
  console.log("Another account that named the agent was refused.");

  // A project's limits hold for an agent whose spending Aperture cannot see.
  const refused = async (why, status = 200) => {
    const reply = await run(owner, { ...request, base: undefined });
    assert.equal(reply.status, status);
    assert.match(reply.text, why);
    assert.equal(agent.calls.length, 0, "A refused run reached the agent");
  };
  const budget = async (values) => {
    const form = await budgetForm(await openSettings(page, base, project), project);
    for (const [label, value] of Object.entries(values)) await form.getByLabel(label).fill(value);
    await form.getByRole("button", { name: "Save budget", exact: true }).click();
    await page.getByText("Project budget saved", { exact: true }).waitFor();
  };
  await budget({ "Estimated US cents per day": "500" });
  await refused(/Remote agents cannot report usage for this project's daily limits/);
  await budget({ "Estimated US cents per day": "", "Seconds per turn": "21" });
  const network = settings(page).getByRole("checkbox", { name: /^External network access/ });
  const allow = async (on) => {
    await network.setChecked(on);
    await page.getByRole("button", { name: "Save project permissions" }).click();
    await page.getByText("Project execution policy saved").last().waitFor();
  };
  await allow(false);
  await refused(/execution policy restricts/, 403);
  await openSettings(page, base, project);
  await allow(true);
  console.log("A daily budget and a blocked capability each kept the agent from being called.");

  // The project's time limit ends the run and tells the agent.
  await openEditor();
  await pick();
  agent.will(keepsWorking);
  await send("Control+Shift+Enter");
  await latest("running", "The job is not running");
  await latest("failed", "The time limit did not end the job", 40_000);
  await stopped();
  await page.keyboard.press("Control+Shift+B");
  await page
    .getByRole("region", { name: "Done" })
    .getByText(`${NAME} did not finish in the time a run may take.`)
    .waitFor();
  console.log("The project's time limit stopped the agent and said so.");

  // Removed, it is gone from the account and cannot be named again.
  await page.goto(base + "/settings?tab=agents", { waitUntil: "networkidle" });
  await page
    .getByRole("listitem")
    .filter({ hasText: NAME })
    .getByRole("button", { name: "Remove" })
    .click();
  await page.getByText("No remote bridges.").waitFor();
  agent.will();
  await refused(/Agent not found\./);
  console.log("A removed agent could not be run again.");

  await page.context().close();
}
