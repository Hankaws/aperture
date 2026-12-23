/**
 * A project with more notes than one run takes: the model is sent the one its task needs,
 * in the built app on a real PostgreSQL database. The paid model is a stand-in on loopback:
 * no provider is reached and nothing is spent. Build first.
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import pg from "pg";
import { answer, callTool, startModelStandIn } from "./model-stand-in.mjs";
import { admin, cleanUp, database, serve } from "./rehearsal.mjs";
import { memory, openSettings, profile, signIn, switcher, waitFor } from "./smoke-projects.mjs";
import { createStagingAccounts } from "./staging-target.mjs";
import { savedDemo } from "./work-journey.mjs";

const TASK = "the second page of tasks starts one row too late";
const NEEDED =
  "src/store.ts — Pages count from one and rows from zero, so take one off the page before you slice the list.";
const NOTES = 60;
const LIMIT = 4000;

/**
 * The oldest and longest note is the one that is needed. Between equals a run gets the newer
 * one, and room left over goes to a shorter one, so it is not there by chance.
 */
const backup = {
  format: "aperture.project-memory",
  version: 1,
  sourceRevision: 0,
  notes: Array.from({ length: NOTES }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    kind: i === 0 ? "Solution" : ["Decision", "Convention", "Failure"][i % 3],
    text:
      i === 0
        ? NEEDED
        : `Screen ${i} keeps its header, its menu and its footer. Ask before a move.`,
    enabled: true,
  })),
};

/** The notes in the last request the model got. */
function sentNotes({ body }) {
  const text = JSON.parse(body)
    .messages.map(({ content }) => content)
    .find((content) => typeof content === "string" && content.includes("Project reference notes"));
  const [json] = text.split("Project reference notes")[1].match(/\[\{.*\}\]/);
  assert(json.length <= LIMIT, `A run was sent ${json.length} characters of notes`);
  return JSON.parse(json).map(({ note }) => note);
}

async function notesJourney(browser, base, owner, model) {
  const page = await profile(browser, base);
  await signIn(page, base, owner);
  const project = await savedDemo(page);

  const notes = memory(await openSettings(page, base, project));
  await notes.getByText("Memory backup and restore", { exact: true }).click();
  await notes.getByLabel("Choose backup JSON").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await notes.getByRole("radio", { name: /^Restore entire backup/ }).check();
  await notes.getByRole("checkbox", { name: /^I reviewed the changes/ }).check();
  await notes.getByRole("button", { name: "Restore backup" }).click();
  await notes
    .getByText(/60\/100 notes .* characters enabled, up to 4000 go with each run/)
    .waitFor();

  await page.goto(base + "/settings?tab=models", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Grok", exact: true }).click();
  await page.getByPlaceholder("xai-…", { exact: true }).fill("xai-not-a-real-key-0000");
  await page.getByRole("button", { name: "Save key" }).click();
  await page.getByText("Linked · 0000").waitFor();
  await page.goto(base + "/app", { waitUntil: "load" });
  await waitFor("The project did not reopen", async () =>
    assert.equal(await switcher(page).inputValue(), project),
  );

  await page.getByPlaceholder(/^Describe the change/).fill(TASK);
  await page.getByRole("button", { name: "Preview project memory" }).click();
  const preview = page.getByRole("region", { name: "Project memory context preview" });
  await preview.getByText(NEEDED).waitFor();
  assert.match(await preview.innerText(), /[1-9]\d* over the context limit/);
  console.log("The preview shows the note a draft needs, out of more than one run takes.");

  // The plan shares no word with the note: only the message before it does.
  model.will(
    callTool("set_plan", { entries: [{ content: "Correct the offset" }] }),
    answer("Ready."),
  );
  await page.getByPlaceholder(/^Describe the change/).press("Enter");
  await page.getByRole("button", { name: "Build it", exact: true }).waitFor();
  const [planned] = model.calls;
  assert(sentNotes(planned).includes(NEEDED), "The plan was made without the note it needs");
  assert(sentNotes(planned).length < NOTES);

  model.calls.length = 0;
  model.will(answer("Nothing to change."));
  await page.getByRole("button", { name: "Build it", exact: true }).click();
  await page.getByText("Nothing to change.").first().waitFor();
  assert(
    sentNotes(model.calls[0]).includes(NEEDED),
    '"Build it." was sent without the note the task before it needs',
  );
  await page.context().close();
  console.log("The model got that note with the plan, and again with the build.");
}

const model = await startModelStandIn();
let browser;
let client;
let site;
try {
  const url = await database("notes");
  site = await serve(8167, url, {
    APERTURE_MODEL: "",
    APERTURE_TEST_MODEL_URL: model.url,
    NODE_OPTIONS: `--import ${new URL("model-stand-in.mjs", import.meta.url)}`,
  });
  client = new pg.Client({ connectionString: url.href });
  await client.connect();
  const [owner] = await createStagingAccounts(client);
  browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM });
  await notesJourney(browser, site.at, owner, model);
} catch (error) {
  console.error(site?.log());
  throw error;
} finally {
  await browser?.close();
  await client?.end();
  model.close();
  await cleanUp();
  await admin.end();
}
