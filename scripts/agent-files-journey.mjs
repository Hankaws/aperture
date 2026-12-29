/**
 * Signed-in checks of an outside agent that opens and writes the project's files by the
 * protocol's own requests, and is sent a second message, selected code and a rule for every
 * project, played by agent-stand-in.mjs. What it was given, what the person was told of that
 * before, and what the project holds after Apply, is the evidence.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { edits, reads, says, writes } from "./agent-stand-in.mjs";
import { editor, mode, profile, signIn, waitFor } from "./smoke-projects.mjs";
import { savedDemo, TASK } from "./work-journey.mjs";

const NAME = "Protocol agent";
// The file that saving the demo made.
const FILE = "rehearsal.txt";
const SECRET = "not-a-real-password";
const TEXT = `password = ${SECRET}\nlast line`;
const HIDDEN = TEXT.replace(SECRET, "[redacted]");
const ADDED = "\nadded by the agent";
const SHORTER = "\nadded";
const NEW = "from-the-agent.txt";
const NOTES = "Notes on the store";
const RULE = "Always leave the first line alone.";

export async function agentFilesJourney(browser, base, owner, { client, agent }) {
  const [streams, bridge] = [agent.streamsUrl, agent.url].map((url) => [`ag_${randomUUID()}`, url]);
  for (const [id, url] of [streams, bridge])
    await client.query(
      "insert into user_agents (id, user_id, name, kind, endpoint) values ($1,$2,$3,'custom',$4)",
      [id, owner.id, NAME, url],
    );
  const page = await profile(browser, base);
  page.setDefaultTimeout(15_000);
  await signIn(page, base, owner);
  const project = await savedDemo(page);
  /** Waits until this file, opened in the editor, shows this text. */
  const shows = async (path, text, why) => {
    // "Rename" and "Delete" stand before the name; "Unsaved" and "Staged diff" after it.
    const name = new RegExp(`^${path}`);
    await page.locator(".file-tree").getByRole("button", { name }).click();
    await waitFor(why, async () => assert.equal(await editor(page).innerText(), text), 10_000);
  };
  const apply = () => page.getByRole("button", { name: "Apply", exact: true }).click();
  const pick = ([id]) => {
    const option = `acp:${id}`;
    const menu = page.locator("select").filter({ has: page.locator(`option[value="${option}"]`) });
    return menu.selectOption(option);
  };
  const say = async (message, keys, ...steps) => {
    agent.will(() => steps);
    await page.getByPlaceholder(/^(Describe the change|Ask about the repo)/).fill(message);
    await page.keyboard.press(keys);
  };
  const send = (...rest) => say(TASK, ...rest);
  /** The message as the agent got it, one text a part. */
  const told = () =>
    agent.calls
      .find((call) => call.method === "session/prompt")
      .params.prompt.map(({ type, text }) => (assert.equal(type, "text"), text));
  const mayDo = () => agent.calls[0].params.clientCapabilities.fs;
  /** The line under the box says that these go to the agent, beside the chat. */
  const goes = (...along) =>
    page
      .locator("[data-composer-meta]")
      .getByText(`This chat${along.join("")} go to ${NAME}`, { exact: true })
      .waitFor();
  /** Every answer the agent got, in order. */
  const got = [];
  const keep = (then) => (answer) => {
    got.push(answer);
    return then?.(answer);
  };

  await editor(page).click();
  await page.keyboard.type(TEXT);

  // On the protocol's own transport, by an agent that knows the files only by what it asks for.
  await pick(streams);
  await goes(" and the project's files");
  await editor(page).focus();
  await page.keyboard.press("Shift+Home");
  await goes(", the project's files", " and the code you selected (line 2)");
  await send(
    "Enter",
    reads("/.env", keep()),
    reads(
      `/${FILE}`,
      keep((text) => [
        writes(`/${FILE}`, text + ADDED, keep()),
        // As Claude Code's adapter does: it writes the file, and reports the lines as well.
        edits(`/${FILE}`, "last line", `last line${ADDED}`),
        reads(`/${FILE}`, keep()),
      ]),
    ),
    says("Added a line."),
  );
  await page.getByText("Staged 1 file").first().waitFor();
  const [task, files, hidden, code] = told();
  assert.equal(task, TASK);
  assert.match(files, new RegExp(`^${FILE}$`, "m"), "The files were not named");
  assert.match(hidden.trim(), /^\[redacted\] in a file stands for a real value /);
  assert.equal(code.trim(), `Selected in the editor: line 2 of ${FILE}\n> last line`);
  assert.deepEqual(got.splice(0), [
    "Not read: .env is a secrets file, which Aperture does not keep.",
    HIDDEN,
    null,
    HIDDEN + ADDED,
  ]);
  assert.deepEqual(mayDo(), { readTextFile: true, writeTextFile: true });
  // A change that waits for Apply is marked in the file it would change.
  await shows(FILE, `${TEXT}\n+${ADDED}`, "The change was not offered as one added line");

  // While it waits, a message that means nothing on its own: the agent starts a new session each time.
  await say(
    "Make it shorter",
    "Enter",
    reads(
      `/${FILE}`,
      keep((text) => [writes(`/${FILE}`, text.replace(ADDED, SHORTER), keep())]),
    ),
    says("It is one word now."),
  );
  await page.getByText("It is one word now.").first().waitFor();
  const [next, said, list] = told();
  assert.equal(next, "Make it shorter");
  assert.ok(said.includes(`\n> ${TASK}\n`), `The first message is not in: ${said}`);
  assert.ok(said.includes("\n> Added a line."), `The first answer is not in: ${said}`);
  assert.match(list, new RegExp(`^Changed already, .*: ${FILE}$`, "m"));
  assert.deepEqual(got.splice(0), [HIDDEN + ADDED, null]);
  await shows(FILE, `${TEXT}\n+${SHORTER}`, "Both changes were not offered as one added line");
  await apply();
  await shows(FILE, TEXT + SHORTER, "What the agent wrote was not applied once, with its password");
  console.log("An outside agent changed a file, then its own change, and the project waited.");

  // It copies the line with the password to a file where nothing can put that back: the editor says why it waits.
  await say(
    "Give the password a file of its own",
    "Enter",
    reads(
      `/${FILE}`,
      keep((text) => [writes("/secret-notes.txt", text.split("\n")[0], keep())]),
    ),
    says("It has one."),
  );
  const note = page.getByRole("list", { name: "Notes to read" }).getByRole("listitem");
  await note
    .getByText(/^secret-notes\.txt: This edit writes \[redacted\] where Aperture hid /)
    .waitFor();
  await note.getByText("+ password = [redacted]", { exact: true }).waitFor();
  assert.deepEqual(got.splice(0), [HIDDEN + SHORTER, null]);
  assert(await page.locator('[data-apply="primary"]').isDisabled());
  await page.getByRole("button", { name: "Reject secret-notes.txt" }).click();
  await note.waitFor({ state: "detached" });
  await shows(FILE, TEXT + SHORTER, "The file with the password changed as well");
  console.log("A change that copied a hidden password waited, with the reason in the editor.");

  // A password picked without its name does not look like one: the agent learns where it is, not what.
  await editor(page).focus();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("End");
  for (let i = 0; i < SECRET.length; i += 1) await page.keyboard.press("Shift+ArrowLeft");
  await goes(", the project's files", " and the code you selected (line 1)");
  await say("What is this?", "Enter", says("It is hidden from me."));
  await page.getByText("It is hidden from me.").first().waitFor();
  assert.equal(told().at(-1).trim(), `Selected in the editor: line 1 of ${FILE}\n> [redacted]`);
  assert(!JSON.stringify(agent.calls).includes(SECRET), "The password was sent");

  // A rule kept from an answer goes with every task, and can be read and taken out before that.
  const rules = page.locator("[data-standing-rules]");
  assert.equal(await rules.count(), 0);
  await page.getByRole("button", { name: "Missed", exact: true }).last().click();
  await page.getByPlaceholder("What should it do next time?").fill(RULE);
  await page.getByRole("button", { name: "Every project", exact: true }).click();
  await page.getByText("Saved for every project").waitFor();
  await rules.getByText("1 rule for every project").click();
  await rules.getByText(RULE, { exact: true }).waitFor();

  // In the background, through a bridge that has only its reply to ask in.
  await pick(bridge);
  const picked = ", the code you selected (line 1)";
  await goes(", the project's files", picked, " and your rule for every project");
  await mode(page).selectOption("autonomous");
  await send(
    "Control+Shift+Enter",
    reads(`/${FILE}`, keep()),
    writes(`/${NEW}`, NOTES, keep()),
    says("Wrote notes."),
  );
  await waitFor("The job did not finish", async () => {
    const { rows } = await client.query(
      "select status from user_jobs where user_id=$1 and project_id=$2",
      [owner.id, project],
    );
    assert.deepEqual(rows, [{ status: "done" }]);
  });
  assert.deepEqual(got.splice(0), [HIDDEN + SHORTER, null]);
  assert.equal(told()[1].trim(), `The person's rules for every project. Follow them:\n- ${RULE}`);
  await page.keyboard.press("Control+Shift+B");
  await page
    .getByRole("region", { name: "Review" })
    .getByRole("button", { name: `${NAME} · background` })
    .click();
  await page.getByText("Wrote notes.").first().waitFor();
  await apply();
  await shows(NEW, NOTES, "The file the agent made was not applied");
  console.log(
    "A file an outside agent made in the background was applied when its job was opened.",
  );

  // Taken out, the rule goes nowhere, and nor does what was selected in the file before this one.
  await rules.getByRole("button", { name: `Remove the rule: ${RULE}` }).click();
  await page
    .locator('[data-sonner-toast][data-y-position="top"]')
    .filter({ hasText: "Rule removed" })
    .getByRole("button", { name: "Undo", exact: true })
    .waitFor();
  await rules.waitFor({ state: "detached" });
  await goes(" and the project's files");

  // Ask is for questions: the agent is not offered to write, and may not.
  // The Undo notification must leave the mode button clickable.
  await page.getByRole("button", { name: /^Mode: / }).click();
  await page.getByRole("menuitemradio", { name: /^Ask/ }).press("Enter");
  await page.getByRole("button", { name: "Mode: Ask", exact: true }).waitFor();
  // Confirming an input method candidate must leave the draft for the next real Enter.
  const composer = page.getByPlaceholder(/^Ask about the repo/);
  await composer.fill(TASK);
  for (const flags of [{ isComposing: true }, { keyCode: 229 }]) {
    const accepted = await composer.evaluate(
      (box, init) =>
        box.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }),
        ),
      flags,
    );
    assert.equal(accepted, true, "Composer intercepted an input method confirmation");
    assert.equal(await composer.inputValue(), TASK);
  }
  await send(
    "Enter",
    reads(`/${NEW}`, keep()),
    writes(`/${FILE}`, "", keep()),
    edits(`/${NEW}`, "Notes", "No notes"),
    says("Nothing to add."),
  );
  await page.getByText("Nothing to add.").first().waitFor();
  for (const path of [FILE, NEW])
    await page.getByText(`Not staged: ${path}. Ask mode does not edit.`).waitFor();
  assert.deepEqual(got, [NOTES, `Not staged: ${FILE}. Ask mode does not edit.`]);
  assert.deepEqual(mayDo(), { readTextFile: true, writeTextFile: false });
  assert.doesNotMatch(told().join(), /rules for every project|Selected in the editor/);
  assert.equal(await page.getByRole("button", { name: "Apply", exact: true }).count(), 0);
  console.log("In Ask mode an outside agent changed nothing, and was told so.");
  console.log(
    "Selected code and a rule for every project went along, and the person was told first.",
  );

  await page.context().close();
}
