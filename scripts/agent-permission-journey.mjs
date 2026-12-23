/**
 * Signed-in checks of an outside agent that asks before it acts, played by
 * agent-stand-in.mjs. What it was told, and by whom, is the evidence.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asks, edits, says } from "./agent-stand-in.mjs";
import {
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

const NAME = "Careful bridge";
const LINE = /return tasks\.slice\(.*\);/;
const COMMAND = "npm install left-pad";
const INSTALL = {
  title: COMMAND,
  kind: "execute",
  rawInput: { command: COMMAND, description: "Adds a package" },
};
const content = [{ type: "diff", path: "/src/store.ts", oldText: null, newText: "" }];
const EMPTY = { title: "Empty the store", kind: "edit", content };
const answers = (picked) => says(`The answer was ${picked}.`);

export async function agentPermissionJourney(browser, base, [owner, stranger], { client, agent }) {
  const page = await profile(browser, base);
  await signIn(page, base, owner);
  const project = await savedDemo(page);
  const [streams, bridge] = [agent.streamsUrl, agent.url].map((url) => [`ag_${randomUUID()}`, url]);
  for (const [id, url] of [streams, bridge])
    await client.query(
      "insert into user_agents (id, user_id, name, kind, endpoint) values ($1,$2,$3,'custom',$4)",
      [id, owner.id, NAME, url],
    );
  const openEditor = async ([id]) => {
    await page.goto(base + "/app", { waitUntil: "load" });
    await waitFor("The project did not reopen", async () =>
      assert.equal(await switcher(page).inputValue(), project),
    );
    const option = `acp:${id}`;
    const menu = page.locator("select").filter({ has: page.locator(`option[value="${option}"]`) });
    await menu.selectOption(option);
  };
  const send = async (keys, ...steps) => {
    agent.will(() => steps);
    await page.getByPlaceholder(/^Describe the change/).fill(TASK);
    await page.keyboard.press(keys);
  };
  const card = page.getByRole("group", { name: `${NAME} asks for permission` }).last();
  const waiting = card.getByText("Needs your answer");
  const pick = (name) => card.getByRole("button", { name, exact: true }).click();
  const told = () => agent.calls.filter((c) => c.method === "answer").map((c) => c.params.outcome);
  const picked = (optionId) => [{ outcome: "selected", optionId }];

  // In the Composer, with an agent on the protocol's own transport.
  await openEditor(streams);
  await send(
    "Enter",
    says("Looking at it. "),
    asks(INSTALL, (option) => {
      const { files } = agent.calls.find((call) => call.method === "session/prompt").params;
      const line = files.find((file) => file.path === "src/store.ts").content.match(LINE)[0];
      return [answers(option), edits("/src/store.ts", line, `${line} // asked first`)];
    }),
  );
  await waiting.waitFor();
  // Said outside the chat too, for someone who is looking at the code.
  await page.getByRole("button", { name: `Needs you Answer ${NAME}` }).waitFor();
  const text = await card.innerText();
  assert(text.includes(`${NAME} wants to run a command on its own server:`), text);
  assert(text.includes(`${COMMAND}\ndescription: Adds a package`), text);
  assert.match(text, /The run ends in [0-4]:\d\d, answered or not\./);
  assert.deepEqual(told(), [], "The agent was answered before the person was");
  await waitFor(
    "The request was not kept with the chat, or could be answered from there",
    async () => {
      const saved = await page.evaluate(() => JSON.stringify(localStorage));
      assert(saved.includes("Adds a package"));
      assert(!saved.includes("ticket"));
    },
  );
  // Someone else sends the owner's own answer, word for word, before it gets there. The
  // filter stays: taken away while the app saves, it breaks that request for the profile's own.
  let theirs = "";
  await page.route("**/_serverFn/**", async (route) => {
    const request = route.request();
    const body = request.postData();
    if (!theirs && body?.includes("optionId")) {
      const { authorization: _, "content-length": __, ...headers } = request.headers();
      const cookie = await sessionCookie({ base, headers: {} }, stranger);
      const reply = await fetch(request.url(), {
        method: "POST",
        headers: { ...headers, cookie, origin: base },
        body,
      });
      theirs = await reply.text();
      assert.deepEqual(told(), [], "Another account answered the agent");
    }
    return route.fallback();
  });
  await pick("Allow");
  await page.getByText("The answer was yes.").waitFor();
  assert.match(theirs, /This request cannot be answered from here\./);
  await card.getByText("You answered: Allow").waitFor();
  assert.deepEqual(told(), picked("yes"));
  await page.getByText("Staged 1 file").first().waitFor();
  await openEditor(bridge);
  await card.getByText("You answered: Allow").waitFor();
  assert.equal(await card.getByRole("button").count(), 0);
  console.log("An outside agent waited for a yes, and got it from the person it asked alone.");

  // With a bridge that answers in its reply. The project's settings count until the answer is sent.
  await send(
    "Enter",
    asks(EMPTY, (option) => [answers(option)]),
  );
  await waiting.waitFor();
  const other = await page.context().newPage();
  await openSettings(other, base, project);
  const allow = async (on) => {
    await settings(other)
      .getByRole("checkbox", { name: /^External network access/ })
      .setChecked(on);
    await other.getByRole("button", { name: "Save project permissions" }).click();
    await other.getByText("Project execution policy saved").last().waitFor();
  };
  await allow(false);
  await pick("Allow");
  await card.getByText("External agents are no longer allowed here. Nothing was sent.").waitFor();
  assert.deepEqual(told(), []);
  await openSettings(other, base, project);
  await allow(true);
  await other.close();
  await pick("Reject");
  await page.getByText("The answer was no.").waitFor();
  assert.deepEqual(told(), picked("no"));
  await page.getByText("Not staged: src/store.ts. The agent asked, then never said").waitFor();
  console.log("A no reached the agent, and a yes did not once the project stopped allowing it.");

  // Stop, while the agent waits.
  await send(
    "Enter",
    asks(INSTALL, () => []),
  );
  await waiting.waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await waitFor("The agent was left waiting after Stop", async () => {
    assert.equal(agent.calls.at(-2).method, "session/cancel");
    assert.deepEqual(told(), [{ outcome: "cancelled" }]);
  });
  await card.getByText("Not answered.").waitFor();
  assert.equal(await waiting.count(), 0);

  // In the background nobody is asked.
  await mode(page).selectOption("autonomous");
  await send(
    "Control+Shift+Enter",
    asks(INSTALL, (option) => [answers(option)]),
  );
  await waitFor("The job did not finish", async () => {
    const { rows } = await client.query(
      "select status from user_jobs where user_id=$1 and project_id=$2",
      [owner.id, project],
    );
    assert.deepEqual(rows, [{ status: "done" }]);
  });
  assert.deepEqual(told(), picked("no"));
  // It changed nothing, and its reply can still be read.
  await page.keyboard.press("Control+Shift+B");
  await page
    .getByRole("region", { name: "Done" })
    .getByRole("listitem")
    .filter({ hasText: `${NAME} · background` })
    .getByRole("button", { name: "Open", exact: true })
    .click();
  await page.getByText(`Not allowed: ${COMMAND} (nobody was there to answer).`).waitFor();
  console.log("An agent that was stopped, or worked with nobody there, was told so.");

  await page.context().close();
}
