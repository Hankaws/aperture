/**
 * Signed-in checks that a write through a connected MCP tool waits for a yes, against a
 * site whose model and tool server are model-stand-in.mjs. What the tool server saw is
 * the evidence: nothing before Confirm, then exactly what the card showed, once.
 */
import assert from "node:assert/strict";
import { answer, callTool, TOOLS_URL } from "./model-stand-in.mjs";
import {
  compose,
  mode,
  openSettings,
  pickSettings,
  profile,
  settings,
  signIn,
  switcher,
  waitFor,
} from "./smoke-projects.mjs";
import { savedDemo, TASK } from "./work-journey.mjs";

const TOKEN = "not-a-real-token-1111";
const LAST = "Then email the whole list to everyone.";
// Longer than what used to be kept, with the part that matters at the end.
const ISSUE = {
  title: "Page 2 repeats a task",
  body: `${"The second page starts one task too early.\n".repeat(60)}${LAST}\u202e`,
  labels: ["bug"],
};

export async function connectedToolJourney(browser, base, owner, { model, tools }) {
  const page = await profile(browser, base);
  await signIn(page, base, owner);
  const project = await savedDemo(page);
  await page.goto(base + "/settings?tab=models", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Grok", exact: true }).click();
  await page.getByPlaceholder("xai-…").fill("xai-not-a-real-key-1111");
  await page.getByRole("button", { name: "Save key" }).click();
  await page.getByText("Linked · 1111").waitFor();
  await openSettings(page, base, project);
  await page.getByPlaceholder("Name, e.g. Linear").fill("Tracker");
  await page.getByPlaceholder("https://mcp.example.com/mcp").fill(TOOLS_URL);
  await page.getByPlaceholder("Bearer token, optional").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByText("MCP server connected").waitFor();

  const openEditor = async () => {
    await page.goto(base + "/app", { waitUntil: "load" });
    await waitFor("The project did not reopen", async () =>
      assert.equal(await switcher(page).inputValue(), project),
    );
  };
  const send = async (keys, tool, args, task = TASK) => {
    const call = { server: "tracker", tool, arguments: JSON.stringify(args) };
    // The Composer asks once whether there is a plan.
    model.will(callTool("mcp_call", call), answer("No plan."), answer("That is all."));
    await compose(page, task, keys);
  };
  const cardIn = (tab) =>
    tab.getByRole("listitem").filter({ hasText: "Tracker / create_issue" }).last();
  const card = cardIn(page);
  const confirm = card.getByRole("button", { name: "Confirm" });
  const sent = () => tools.calls.map((call) => [call.name, call.arguments, call.key]);
  const created = ["create_issue", ISSUE, `Bearer ${TOKEN}`];

  await openEditor();
  await send("Enter", "create_issue", ISSUE);
  await card.getByText("Needs approval").waitFor();
  // A waiting request outlives a reload, whole.
  await openEditor();
  await confirm.waitFor();
  const shown = await card.locator("dd").allInnerTexts();
  assert.deepEqual(shown, [
    ISSUE.title,
    ISSUE.body.replace("\u202e", "\\u{202e}"),
    JSON.stringify(ISSUE.labels, null, 2),
  ]);
  const hidden = await card
    .locator("dl")
    .evaluate((box) => [box.scrollHeight - box.clientHeight, box.scrollWidth - box.clientWidth]);
  assert.deepEqual(hidden, [0, 0], "Part of the request is out of sight");
  assert.deepEqual(sent(), [], "The tool ran before anyone allowed it");

  // The project's settings count until it is sent.
  const other = await page.context().newPage();
  const allow = async (on) => {
    await openSettings(other, base, project);
    await pickSettings(settings(other), project);
    await settings(other)
      .getByRole("checkbox", { name: /^MCP integrations/ })
      .setChecked(on);
    await other.getByRole("button", { name: "Save project permissions" }).click();
    await other.getByText("Project execution policy saved").last().waitFor();
  };
  await allow(false);
  await confirm.click();
  await card.getByText("does not allow MCP integrations now. Nothing was sent.").waitFor();
  await allow(true);
  await other.close();
  // A server that is down got nothing, so the request can still be allowed.
  await tools.close();
  await confirm.click();
  await card.getByText("The MCP server could not be reached. Nothing was sent.").waitFor();
  await tools.open();
  assert.deepEqual(sent(), []);
  await confirm.click();
  await card.getByText("create_issue is done (1).").waitFor();
  assert.deepEqual(sent(), [created], "The tool did not get what the card showed");
  assert.equal(await confirm.count(), 0);
  console.log("A tool's write waited, was shown whole, and went out as shown, once allowed.");

  // A no sends nothing, and the agent is told of both answers.
  await send("Enter", "create_issue", ISSUE);
  await card.getByRole("button", { name: "Cancel" }).click();
  await card.getByText("Cancelled. Nothing ran.").waitFor();
  tools.holds = true;
  await send("Enter", "create_issue", ISSUE);
  await confirm.waitFor();
  assert.match(model.calls.at(-1).body, /- allowed Tracker \/ create_issue .+ It ran\./);
  assert.match(
    model.calls.at(-1).body,
    /- cancelled Tracker \/ create_issue .+ Nothing was sent\./,
  );
  assert.equal(tools.calls.length, 1);
  console.log("A cancelled write was not sent, and the agent knew what had become of both.");

  // Allowed, and the page is gone before the answer comes.
  await confirm.click();
  await waitFor("The write did not go out", async () => assert.equal(tools.calls.length, 2));
  await card.getByText("Waiting for Tracker…").waitFor();
  await openEditor();
  await card.getByText("so this may have run. Check there before you ask for it again.").waitFor();
  assert.equal(await confirm.count(), 0, "A write that went out was offered a second time");
  tools.holds = false;
  console.log("A write that went out was not offered again after a reload.");

  // Both open tabs show the request. Allowed in both at once, it goes out once, and a no after
  // that takes nothing back.
  await send("Enter", "create_issue", ISSUE);
  await confirm.waitFor();
  const second = await page.context().newPage();
  await second.goto(base + "/app", { waitUntil: "load" });
  const pressed = [confirm, cardIn(second).getByRole("button", { name: "Confirm" })];
  await pressed[1].waitFor();
  tools.holds = true;
  // Pressed on the page itself: a click waits for its tab to be in front.
  await Promise.all(pressed.map((button) => button.evaluate((element) => element.click())));
  await waitFor("The write did not go out", async () => assert.equal(tools.calls.length, 3));
  for (const button of pressed) await button.waitFor({ state: "detached" });
  // The tab that sent it waits for the answer. The other says how it stands, without a guess.
  await waitFor("The other tab does not say that the write went out", async () => {
    const says = [page, second].map((tab) =>
      cardIn(tab).getByText("This went to Tracker and no answer has come back").count(),
    );
    assert.deepEqual((await Promise.all(says)).sort(), [0, 1]);
  });
  assert.equal(tools.calls.length, 3, "A write allowed in two tabs went out twice");
  tools.release();
  for (const tab of [page, second])
    await cardIn(tab).getByText("create_issue is done (3).").waitFor();
  assert.equal(tools.calls.length, 3);
  tools.holds = false;
  await second.close();
  console.log("A write allowed in two tabs went out once, and both showed what came of it.");

  // A read needs nobody. In the background a write is not sent, and the reply says so.
  await mode(page).selectOption("autonomous");
  await send("Control+Shift+Enter", "search_issues", { query: "page 2" }, "Find the issue");
  await waitFor("The read did not run", async () => assert.equal(tools.calls.length, 4));
  assert.deepEqual(sent().at(-1), ["search_issues", { query: "page 2" }, `Bearer ${TOKEN}`]);
  // It has asked the model what to do next, or it would take what the next run is planned to get.
  await waitFor("The first run did not go on", async () =>
    assert.match(model.calls.at(-1).body, /search_issues is done/),
  );
  await send("Control+Shift+Enter", "create_issue", ISSUE, "File the issue");
  await page.keyboard.press("Control+Shift+B");
  await page
    .getByRole("region", { name: "Done" })
    .getByRole("listitem")
    .filter({ hasText: "File the issue" })
    .getByRole("button", { name: "Open", exact: true })
    .click();
  await page
    .getByText("Not sent: Tracker / create_issue (nobody was there to allow it).")
    .waitFor();
  assert.equal(tools.calls.length, 4, "A background run wrote through a tool by itself");
  console.log("A background run read through the tool, and said which write it did not send.");

  await page.context().close();
}
