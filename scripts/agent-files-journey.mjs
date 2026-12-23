/**
 * Signed-in checks of an outside agent that opens and writes the project's files by the
 * protocol's own requests, and is sent a second message, played by agent-stand-in.mjs. What
 * it was given, and what the project holds after Apply, is the evidence.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { edits, reads, says, writes } from "./agent-stand-in.mjs";
import { editor, mode, profile, signIn, waitFor } from "./smoke-projects.mjs";
import { savedDemo, TASK } from "./work-journey.mjs";

const NAME = "Protocol agent";
// The file that saving the demo made.
const FILE = "rehearsal.txt";
const TEXT = "password = not-a-real-password\nlast line";
const HIDDEN = TEXT.replace("not-a-real-password", "[redacted]");
const ADDED = "\nadded by the agent";
const SHORTER = "\nadded";
const NEW = "from-the-agent.txt";
const NOTES = "Notes on the store";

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
  const [task, files] = told();
  assert.equal(task, TASK);
  assert.match(files, new RegExp(`^${FILE}$`, "m"), "The files were not named");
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

  // In the background, through a bridge that has only its reply to ask in.
  await pick(bridge);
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

  // Ask is for questions: the agent is not offered to write, and may not.
  await page.getByRole("button", { name: /^Mode: / }).click();
  await page.getByRole("menuitemradio", { name: /^Ask/ }).click();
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
  assert.equal(await page.getByRole("button", { name: "Apply", exact: true }).count(), 0);
  console.log("In Ask mode an outside agent changed nothing, and was told so.");

  await page.context().close();
}
