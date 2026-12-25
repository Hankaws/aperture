/**
 * Signed-in acceptance of unattended work: schedules, server jobs, saved teams
 * and restoring memory. staging-acceptance.mjs runs it before the project
 * journey, which then deletes the same account.
 *
 * `connect` opens a connection to the site's own database. This makes the test
 * account's own schedule due, and holds its own budget row so that a job stays
 * queued long enough to press its buttons.
 */
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import {
  addNote,
  budgetForm,
  createProject,
  editor,
  memory,
  mode,
  note,
  openSettings,
  pickSettings,
  profile,
  signIn,
  waitFor,
  switcher,
} from "./smoke-projects.mjs";
import { sessionCookie } from "./staging-target.mjs";

// The replay model has a recorded answer for this on the demo project.
export const TASK = "Fix the off-by-one in listTasks";
const FIXED = "return tasks.slice(start, start + pageSize);";
const TEAM = "Rehearsal pair";

export async function workJourney(browser, base, [owner, stranger], options) {
  const { client, connect, secret, headers = {} } = options;
  const page = await profile(browser, base, headers);
  const asked = [];
  page.on("dialog", (dialog) => {
    // createProject answers its own prompt.
    if (dialog.type() !== "confirm") return;
    asked.push(dialog.message());
    return dialog.accept();
  });
  await signIn(page, base, owner);
  const project = await savedDemo(page);
  const mine = [owner.id, project];
  const rows = async (text) => (await client.query(text, mine)).rows;
  const jobs = () =>
    rows("select status from user_jobs where user_id=$1 and project_id=$2 order by created_at");
  const statuses = async () => (await jobs()).map((job) => job.status);
  const settled = (expected, why) =>
    waitFor(why, async () => assert.deepEqual(await statuses(), expected));
  const revision = async () =>
    (await rows("select revision from project_workspaces where user_id=$1 and project_id=$2"))[0]
      .revision;

  await savedTeam(page);
  console.log("A saved team came back after a reload.");

  const tick = (token = secret) =>
    fetch(`${base}/api/schedules`, {
      method: "POST",
      headers: { ...headers, authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(60_000),
    });
  const runDue = async () => {
    await rows("update project_schedules set next_run=now() where user_id=$1 and project_id=$2");
    const reply = await tick();
    assert.equal(reply.status, 200, "The scheduler refused its own secret");
    return reply.json();
  };

  const schedules = (section) => section.getByRole("region", { name: "Recurring tasks" });
  const task = (section) => schedules(section).locator("article").filter({ hasText: TASK });
  let section = await openSettings(page, base, project);
  await schedules(section).getByLabel("Task").fill(TASK);
  await schedules(section).getByLabel("First run (local time)").fill("2099-01-01T09:00");
  await schedules(section).getByLabel("Repeat").selectOption("10080");
  await schedules(section).getByRole("button", { name: "Schedule task" }).click();
  await task(section).getByText("Weekly · Waiting for project permissions").waitFor();
  assert.equal((await tick("x".repeat(secret.length))).status, 401);
  assert.equal((await runDue()).queued, 0);
  assert.deepEqual(await statuses(), [], "A schedule ran without the project's permission");
  const budget = await budgetForm(section, project);
  await budget.getByLabel("Concurrent background jobs").fill("1");
  await budget.getByRole("button", { name: "Save budget", exact: true }).click();
  await page.getByText("Project budget saved", { exact: true }).waitFor();

  const openEditor = async () => {
    await page.goto(base + "/app", { waitUntil: "load" });
    await waitFor("The project did not reopen", async () =>
      assert.equal(await switcher(page).inputValue(), project),
    );
  };
  await openEditor();
  await mode(page).selectOption("autonomous");
  await waitFor("Autonomous mode was not saved", async () => {
    assert(await mode(page).isEnabled());
    assert.equal(
      (await rows("select aperture_autonomy_mode($1,$2,null::timestamptz) as mode"))[0].mode,
      "autonomous",
    );
  });
  const saved = await revision();
  // Two schedulers at once, as when a host's timer fires twice.
  await rows("update project_schedules set next_run=now() where user_id=$1 and project_id=$2");
  const both = await Promise.all([tick(), tick()].map(async (reply) => (await reply).json()));
  assert.equal(both[0].queued + both[1].queued, 1, "A due task did not run exactly once");
  await settled(["done"], "The scheduled job did not finish");
  assert.equal(await revision(), saved, "An unattended job changed the saved project by itself");
  await openEditor();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("button", { name: "Apply 1 file" }).click({ timeout: 60_000 });
  await page
    .locator(".file-tree")
    .getByRole("button", { name: /^store\.ts/ })
    .click();
  await waitFor("The scheduled change was not applied", async () =>
    assert((await editor(page).innerText()).includes(FIXED)),
  );
  await waitFor("The applied change was not saved", async () =>
    assert.notEqual(await revision(), saved),
  );
  console.log("A schedule waited for permission, ran once, and its change waited for Apply.");

  // Holds the budget row a claim needs. The holder queues behind the scheduler's
  // own insert, so it gets the row before the new job's claim can.
  const [first, holder] = [await connect(), await connect()];
  const lock = "select 1 from project_budgets where user_id=$1 and project_id=$2 for update";
  const blockedBy = async (pid) =>
    (
      await client.query(
        "select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))",
        [pid],
      )
    ).rows[0].n;
  const pidOf = async (c) => (await c.query("select pg_backend_pid() as pid")).rows[0].pid;
  const queueHeld = async () => {
    await first.query("begin");
    await first.query(lock, mine);
    const queued = runDue();
    const firstPid = await pidOf(first);
    await waitFor("The scheduler did not reach the held row", async () =>
      assert((await blockedBy(firstPid)) > 0),
    );
    await holder.query("begin");
    const holderPid = await pidOf(holder);
    const held = holder.query(lock, mine);
    await waitFor("The holder is not waiting yet", async () => {
      const { rows: waiting } = await client.query(
        "select cardinality(pg_blocking_pids($1)) as n",
        [holderPid],
      );
      assert(waiting[0].n > 0);
    });
    await first.query("commit");
    await held;
    assert.equal((await queued).queued, 1);
    await openEditor();
    return () => holder.query("commit");
  };

  let release = await queueHeld();
  await page.getByRole("button", { name: "Pause job" }).click();
  await page.getByRole("button", { name: "Resume job" }).waitFor();
  await release();
  await delay(1000);
  assert.deepEqual(await statuses(), ["done", "paused"], "A paused job was started anyway");
  await page.getByRole("button", { name: "Resume job" }).click();
  await settled(["done", "done"], "The resumed job did not finish");

  release = await queueHeld();
  await page.getByRole("button", { name: "Stop job" }).click();
  await settled(["done", "done", "stopped"], "The job was not stopped");
  await release();
  await delay(1000);
  assert.deepEqual(await statuses(), ["done", "done", "stopped"], "A stopped job ran anyway");
  await page.keyboard.press("Control+Shift+B");
  await page.getByRole("button", { name: "Retry job" }).click();
  await settled(["done", "done", "done"], "The retried job did not finish");
  await page.keyboard.press("Escape");
  console.log("Pause, resume, stop and retry each did what they say to a queued job.");

  release = await queueHeld();
  section = await openSettings(page, base, project);
  await task(section).getByRole("button", { name: "Pause", exact: true }).click();
  await task(section).getByText("Weekly · Paused").waitFor();
  await settled(["done", "done", "done", "stopped"], "Pausing left its queued run waiting");
  await release();
  assert.equal((await runDue()).queued, 0, "A paused schedule ran");
  console.log("Pausing a schedule cancelled its waiting run and stopped the next one.");

  await strangerSeesNothing(page, base, headers, await sessionCookie({ base, headers }, stranger), {
    project,
    // Jobs and teams, then schedules.
    visits: [
      [2, openEditor],
      [3, () => openSettings(page, base, project)],
    ],
  });
  console.log("Another signed-in owner replayed those requests and got nothing.");

  await task(section).getByRole("button", { name: "Delete", exact: true }).click();
  await task(section).waitFor({ state: "detached" });

  await restoredMemory(page, base, project, openEditor);
  for (const question of [/Delete this schedule/, /Delete this project note/, /will not transfer/])
    assert(
      asked.some((message) => question.test(message)),
      `Nothing asked ${question}`,
    );
  console.log("A memory backup restored exactly, and joined another project switched off.");
  await page.context().close();
}

/** Opens the demo and saves it as this account's own project. Returns its id. */
/** The demo project with one file of its own: until it is edited, it is not worth keeping. */
export async function editedDemo(page, file) {
  await page.getByRole("button", { name: "Try the demo" }).click();
  await page.getByRole("button", { name: "New file", exact: true }).click();
  await page.getByPlaceholder("src/lib/new.ts").fill(file);
  await page.getByRole("button", { name: "Create", exact: true }).click();
}

export async function savedDemo(page) {
  await editedDemo(page, "rehearsal.txt");
  let project;
  await waitFor("The edited demo was not saved as a project", async () => {
    project = await switcher(page).inputValue();
    assert(project);
  });
  return project;
}

async function savedTeam(page) {
  await page.getByRole("button", { name: TASK }).click();
  const add = page.getByRole("button", { name: "Add", exact: true });
  await add.click();
  await add.click();
  const workers = page.getByRole("button", { name: "Remove worker" });
  await waitFor("Two workers were not added", async () => assert.equal(await workers.count(), 2));
  // The plan names two files, and a team is refused while one has no builder.
  const files = page.getByText("Model and files");
  for (const [i, path] of ["src/store.ts", "tests/store.test.ts"].entries()) {
    await files.nth(i).click();
    await page.getByLabel(`Assign file to worker ${i + 1}`).selectOption(path);
  }
  const start = page.getByLabel("Start builder 2");
  await start.selectOption({ index: 1 });
  // Read whether or not the lists are unfolded.
  const members = async () => [
    await page
      .locator('button[aria-label^="Unassign "]')
      .evaluateAll((all) => all.map((button) => button.getAttribute("aria-label"))),
    (await start.count()) ? await start.inputValue() : null,
  ];
  const before = await members();
  assert(before[0].length > 2 && before[1], "The team has no files or build order to save");
  await page.getByText(/^Project teams/).click();
  await page.getByLabel("Team name").fill(TEAM);
  await page.getByRole("button", { name: "Save new" }).click();
  await page.getByText("Project team saved.").waitFor();
  await page.reload({ waitUntil: "networkidle" });
  await page.getByText("Project teams (1)").click();
  assert.notDeepEqual(await members(), before);
  await page.getByRole("button", { name: `Load ${TEAM}` }).click();
  await waitFor("The team did not come back as saved", async () =>
    assert.deepEqual(await members(), before),
  );
}

/** Replays every request that showed the owner their work, with another owner's session. */
async function strangerSeesNothing(page, base, extra, cookie, { project, visits }) {
  const seen = new Map();
  const watch = (response) => {
    const request = response.request();
    const asked = decodeURIComponent(request.url()) + request.postData();
    if (!asked.includes("/_serverFn") || !asked.includes(project)) return;
    void response.text().then(
      async (text) => {
        const shown = [TASK, TEAM].find((marker) => text.includes(marker));
        if (shown) seen.set(asked, { request, shown, headers: await request.allHeaders() });
      },
      () => {}, // The page moved on before this one arrived.
    );
  };
  page.on("response", watch);
  for (const [count, visit] of visits) {
    await visit();
    await waitFor("Jobs, schedules and teams were not all requested", async () =>
      assert(seen.size >= count, `Saw ${seen.size} of ${count}`),
    );
  }
  page.off("response", watch);
  for (const { request, shown, headers } of seen.values()) {
    const as = async (session) => {
      const reply = await fetch(request.url(), {
        method: request.method(),
        body: request.postData() ?? undefined,
        headers: {
          ...extra,
          accept: headers.accept,
          ...(headers["content-type"] && { "content-type": headers["content-type"] }),
          ...(headers["x-tsr-serverfn"] && { "x-tsr-serverfn": headers["x-tsr-serverfn"] }),
          origin: base,
          cookie: session,
        },
      });
      return reply.text();
    };
    assert((await as(headers.cookie)).includes(shown), "The owner's own replay failed");
    const theirs = await as(cookie);
    assert(!theirs.includes(shown), "Another owner read this project's work");
    assert(!/Unauthorized/i.test(theirs), "The other session was refused, so this proved nothing");
  }
}

async function restoredMemory(page, base, project, openEditor) {
  let section = await openSettings(page, base, project);
  await addNote(section, "keep-this-note");
  await addNote(section, "lose-this-note");
  const backup = memory(section).getByText("Memory backup and restore", { exact: true });
  await backup.click();
  const event = page.waitForEvent("download");
  await memory(section).getByRole("button", { name: "Download memory backup" }).click();
  const file = await (await event).path();
  await note(section, "lose-this-note").getByRole("button", { name: "Delete" }).click();
  await note(section, "lose-this-note").waitFor({ state: "detached" });
  await addNote(section, "newer-note");
  const choose = () =>
    memory(section)
      .getByLabel("Choose backup JSON")
      .setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: contents });
  const { readFile } = await import("node:fs/promises");
  const contents = await readFile(file);
  await choose();
  await memory(section)
    .getByRole("radio", { name: /^Restore entire backup/ })
    .check();
  await memory(section).getByText("1 to add · 0 to replace · 1 to remove").waitFor();
  await memory(section)
    .getByRole("checkbox", { name: /^I reviewed the changes/ })
    .check();
  await memory(section).getByRole("button", { name: "Restore backup" }).click();
  const shows = async (expected) => {
    await waitFor("The notes are not what the backup held", async () => {
      for (const [text, status] of Object.entries(expected)) {
        const article = memory(section).locator("article").filter({ hasText: text });
        if (!status) assert.equal(await article.count(), 0);
        else assert.match(await article.innerText(), new RegExp(`Decision · ${status}`));
      }
    });
  };
  const restored = { "keep-this-note": "Enabled", "lose-this-note": "Enabled", "newer-note": null };
  await shows(restored);

  await openEditor();
  const other = await createProject(page, "second-work-project");
  section = await openSettings(page, base, other);
  await shows({ "keep-this-note": null, "lose-this-note": null });
  await memory(section).getByText("Memory backup and restore", { exact: true }).click();
  await choose();
  await memory(section).getByRole("button", { name: "Import missing notes" }).click();
  await shows({ "keep-this-note": "Disabled", "lose-this-note": "Disabled" });
  await pickSettings(section, project);
  await shows(restored);
}
