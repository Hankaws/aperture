/**
 * From an older version to this one and back, with people at work, on one real PostgreSQL
 * database. Both built apps run at the same time behind one address, as on a host that moves
 * traffic over: an old server ends its job after the new one took over, a tab left open talks
 * to a newer server and later to an older one, and the older version opens what this one saved.
 *
 *   node scripts/test-upgrade-and-back-postgres.mjs <built checkout of the older version>
 *
 * Build both checkouts first. The paid model is a stand-in on loopback: nothing is spent.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import http from "node:http";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import pg from "pg";
import { after, answer, callTool, refuse, startModelStandIn } from "./model-stand-in.mjs";
import { admin, cleanUp, database, migrate, ROOT, SCHEDULE_SECRET, serve } from "./rehearsal.mjs";
import {
  compose,
  editor,
  memory,
  openSettings,
  profile,
  restoreNotes,
  signIn,
  switcher,
  waitFor,
} from "./smoke-projects.mjs";
import { createStagingAccounts, ownedRows } from "./staging-target.mjs";
import { savedDemo } from "./work-journey.mjs";

const OLD = resolve(process.argv[2] ?? "");
for (const root of [OLD, ROOT])
  assert(existsSync(join(root, ".vercel/output")), `Build ${root} first`);
const PORT = 8168;
const BASE = `http://127.0.0.1:${PORT}`;
const TASK = "Raise the page size";
/** More than one run takes. */
const NOTES = Array.from({ length: 60 }, (_, i) => ({
  kind: "Decision",
  text: `Screen ${i} keeps its header, its menu and its footer. Ask before a move.`,
}));

/** The one address people know. `to` says which server it leads to. */
async function frontDoor() {
  let port;
  const server = http.createServer((request, response) => {
    const { method, url: path, headers } = request;
    const onward = http.request({ host: "127.0.0.1", port, method, path, headers }, (reply) => {
      response.writeHead(reply.statusCode, reply.headers);
      reply.pipe(response);
    });
    onward.on("error", () => response.destroy());
    response.on("close", () => onward.destroy());
    request.pipe(onward);
  });
  await new Promise((done) => server.listen(PORT, "127.0.0.1", done));
  return {
    to: ({ at }) => (port = new URL(at).port),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

const model = await startModelStandIn();
const front = await frontDoor();
const servers = [];
let browser;
let client;
try {
  const url = await database("and_back");
  const extra = {
    BETTER_AUTH_URL: BASE,
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    APERTURE_SECRETS_KEY: randomBytes(32).toString("hex"),
    APERTURE_MODEL: "",
    APERTURE_TEST_MODEL_URL: model.url,
    NODE_OPTIONS: `--import ${new URL("model-stand-in.mjs", import.meta.url)}`,
    // As on Grok's hosting, where an account can be deleted without a journal.
    GROK_PROJECT_ID: "rehearsal",
    // Explicitly select the independent edition for these loopback test servers.
    APERTURE_DEPLOYMENT_MODE: "self-hosted",
  };
  const start = async (port, root) => {
    const server = await serve(port, url, extra, root);
    servers.push(server);
    return server;
  };
  const old = await start(8169, OLD);
  front.to(old);
  client = new pg.Client({ connectionString: url.href });
  await client.connect();
  const rows = async (text, params) => (await client.query(text, params)).rows;
  const [ann, bob] = await createStagingAccounts(client);
  // More runs than the account's own cap of a dollar a day allows.
  for (const { id } of [ann, bob])
    await rows(
      "insert into user_settings(user_id,plan,grok_key,session_cap_cents) values ($1,'team','xai-not-a-real-key-0000',2000)",
      [id],
    );

  browser = await chromium.launch({
    ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
  });
  const open = async (account) => {
    const page = await profile(browser, BASE);
    page.broken = [];
    page.on("pageerror", (error) => page.broken.push(error.message));
    await signIn(page, BASE, account);
    return page;
  };
  const tab = await open(ann);
  const project = await savedDemo(tab);
  const mine = [ann.id, project];
  await rows(
    "insert into project_autonomy_policies(user_id,project_id,mode) values ($1,$2,'autonomous') on conflict (user_id,project_id) do update set mode='autonomous'",
    mine,
  );
  await rows(
    "insert into project_schedules(id,user_id,project_id,instruction,every_minutes,next_run) values ('s',$1,$2,$3,10080,now())",
    [...mine, TASK],
  );

  const openEditor = async (page) => {
    await page.goto(BASE + "/app", { waitUntil: "load" });
    await waitFor("The project did not open", async () =>
      assert.equal(await switcher(page).inputValue(), project),
    );
  };
  const revision = async () =>
    (
      await rows("select revision::int as r from project_workspaces where project_id=$1", [project])
    )[0].r;
  const typed = async (page, text) => {
    const before = await revision();
    await editor(page).click();
    await page.keyboard.type(text);
    await waitFor("What was typed was not saved", async () => assert((await revision()) > before));
  };
  const chat = async (page, text) => {
    // Where a change is expected, a reply without one is asked for once more.
    model.will(answer(text), answer(text));
    await compose(page, "Say something about this project");
    await page.getByText(text).first().waitFor();
    // Its text is there before the second request, which would take the next plan's answer.
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "hidden" });
  };
  const works = async (page, name) => {
    await typed(page, `// ${name}`);
    await chat(page, `Read by ${name}.`);
  };
  const tick = async (server) => {
    const reply = await fetch(`${server.at}/api/schedules`, {
      method: "POST",
      headers: { authorization: `Bearer ${SCHEDULE_SECRET}` },
      signal: AbortSignal.timeout(20_000),
    });
    assert.equal(reply.status, 200);
    return reply.json();
  };
  const job = async () =>
    (
      await rows("select * from user_jobs where project_id=$1 order by created_at desc", [project])
    )[0];
  const jobIs = (status) =>
    waitFor(`The job is not ${status}`, async () => assert.equal((await job()).status, status));
  const runJob = async (server, ...behaviour) => {
    model.will(...behaviour);
    model.calls.length = 0;
    await rows("update project_schedules set next_run=now() where project_id=$1", [project]);
    assert.equal((await tick(server)).queued, 1);
    await waitFor("The job did not reach the model", async () => assert(model.calls.length > 0));
  };
  const onBoard = async (page, column) => {
    await openEditor(page);
    await page.keyboard.press("Control+Shift+B");
    const card = page.getByRole("region", { name: column }).getByRole("listitem").first();
    await card.getByText(TASK).waitFor();
    return card;
  };
  const deleted = async (page, account) => {
    await page.goto(BASE + "/settings?tab=plan", { waitUntil: "networkidle" });
    await page.getByLabel("Type delete to confirm").fill("delete");
    await page.getByRole("button", { name: "Delete account", exact: true }).click();
    await waitFor("The account was not deleted", async () =>
      assert.deepEqual(await ownedRows(client, account.id), []),
    );
  };

  const other = await open(bob);
  await savedDemo(other);
  await migrate(url);
  await works(tab, "the old version on the new schema");
  await runJob(old, answer("Nothing to change."));
  await jobIs("done");
  await deleted(other, bob);
  console.log("The older version works on this schema, and an account it deletes leaves nothing.");

  let finish;
  const told = new Promise((done) => (finish = done));
  await runJob(old, after(told, answer("Ended by the old server.")));
  const now = await start(8170, ROOT);
  front.to(now);
  const phone = await open(ann);
  await onBoard(phone, "Working");
  assert.equal((await tick(now)).continued, 0, "A job was taken from a server that is still there");
  assert.equal(model.calls.length, 1);
  finish();
  await jobIs("done");
  await onBoard(phone, "Done");
  console.log(
    "The old server ended its job after traffic had moved, and the new version shows it.",
  );

  await works(tab, "an old tab on the new version");
  assert.deepEqual(tab.broken, []);
  // The file of that page is gone with the old version, so the app loads itself again.
  await tab.getByRole("link", { name: "Settings" }).first().click();
  await tab.getByRole("heading", { name: "Settings", exact: true }).waitFor();
  await openEditor(tab);
  tab.broken.length = 0;
  await tab.getByText("Read by an old tab on the new version.").first().waitFor();
  console.log("A tab left open works on the new version, and finds its way to a newer page.");

  await chat(tab, "Said by the new version.");
  const broke = refuse(402, "Your account has no credit left");
  await rows(
    "insert into project_second_models(user_id,project_id,source) values ($1,$2,'openai')",
    mine,
  );
  await runJob(now, callTool("read_file", { path: "src/store.ts" }), broke, broke, broke);
  await jobIs("failed");
  assert((await rows("select step from user_job_steps where step like 'model#%'")).length > 0);
  assert((await job()).figures);

  await restoreNotes(await openSettings(tab, BASE, project), NOTES);
  await memory(tab).getByText("60/100 notes").waitFor();

  await openEditor(phone);
  await migrate(url, OLD);
  front.to(old);
  await works(phone, "a new tab on the old version");
  // It said so for every reply it could not read, and then saved after all, or not.
  assert.deepEqual(await phone.locator("[data-sonner-toast]").allTextContents(), []);
  assert.match(model.calls.at(-1).body, /Screen \d+ keeps its header/, "No note went along");
  await memory(await openSettings(tab, BASE, project))
    .getByText("60/100 notes")
    .waitFor();
  await openEditor(tab);
  await tab.getByText("Said by the new version.").first().waitFor();
  const failed = await onBoard(tab, "Done");
  model.calls.length = 0;
  model.will(answer("Nothing to change."));
  await failed.getByRole("button", { name: "Retry job" }).click();
  await jobIs("done");
  const { messages } = JSON.parse(model.calls[0].body);
  assert(
    messages.some((message) => message.role === "tool"),
    "The older version lost a step",
  );
  assert.deepEqual(await rows("select step from user_job_steps"), []);
  assert.deepEqual([...tab.broken, ...phone.broken], []);
  await deleted(tab, ann);
  console.log("The older version opens, runs and deletes what this one has saved.");
} catch (error) {
  for (const server of servers) console.error(server.log());
  throw error;
} finally {
  await browser?.close();
  await client?.end();
  model.close();
  front.close();
  await cleanUp();
  await admin.end();
}
