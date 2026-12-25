import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { emptyDatabase } from "../src/lib/backup/empty-database.ts";
import { keyOf, lockText } from "../src/lib/backup/lock.ts";
import { newPass, passHolds } from "../src/lib/backup/pass.ts";
import { sentCopy } from "../src/lib/backup/send.server.ts";
import { takeStep } from "../src/lib/backup/step.ts";
import { openText, sealFiles, sealText } from "../src/lib/security/at-rest.ts";

const TOOL = fileURLToPath(new URL("./backup.ts", import.meta.url));
const WORKFLOW = readFileSync(new URL("../docs/backup.yml", import.meta.url), "utf8");
const folder = mkdtempSync(join(tmpdir(), "aperture-backup-"));

/** The script in the workflow's first step, as GitHub gives it to `node {0}`: a file without a name. */
function nightlyScript() {
  const [, indented] = /shell: node \{0\}\n +run: \|\n([\s\S]*?)\n\n {6}- name:/.exec(WORKFLOW);
  const indent = /^ */.exec(indented)[0];
  const file = join(folder, "0a1b2c3d");
  writeFileSync(file, indented.replaceAll(new RegExp(`^${indent}`, "gm"), ""));
  return file;
}
const NIGHTLY = nightlyScript();

// The pauses between the tries are minutes.
const HURRY = join(folder, "hurry.cjs");
writeFileSync(
  HURRY,
  `const real = setTimeout;
   globalThis.setTimeout = (work, ms, ...rest) => {
     if (ms < 60_000) return real(work, ms, ...rest);
     console.log("paused " + ms / 60_000);
     return real(work, 1, ...rest);
   };`,
);

const run = (args, env, cwd) =>
  new Promise((resolve) =>
    execFile(process.execPath, args, { env: { PATH: process.env.PATH, ...env }, cwd }, (...end) => {
      const [error, stdout, stderr] = end;
      resolve({ code: error?.code ?? 0, out: stdout + stderr });
    }),
  );

const tool = (...args) =>
  run(["--experimental-strip-types", "--no-warnings", TOOL, ...args], { HOME: folder });

async function serve(handle) {
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    const { status = 200, body } = await handle(req, Buffer.concat(parts));
    res.statusCode = status;
    if (body instanceof ReadableStream) Readable.fromWeb(body).pipe(res);
    else res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** Runs the nightly script against a site that gives these answers in turn. GitHub is one with it. */
async function nightly(...answers) {
  const cwd = mkdtempSync(join(folder, "run-"));
  const asked = [];
  const site = await serve(async (req) => {
    asked.push(`${req.method} ${req.url} ${req.headers.authorization}`);
    if (req.url.startsWith("/token")) return { body: { value: `run-${asked.length}` } };
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    return typeof answer === "function" ? answer(site.url) : answer;
  });
  const files = Object.fromEntries(
    ["GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY"].map((name) => [name, join(cwd, name)]),
  );
  for (const file of Object.values(files)) writeFileSync(file, "");
  const { code, out } = await run(
    [NIGHTLY],
    {
      ...files,
      NODE_OPTIONS: `--require ${HURRY}`,
      SITE: site.url,
      KNOWN_UNREADABLE: "2",
      GITHUB_REPOSITORY_ID: "4711",
      ACTIONS_ID_TOKEN_REQUEST_URL: `${site.url}/token?v=1`,
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "t",
    },
    cwd,
  );
  site.close();
  const [output, summary] = Object.values(files).map((file) => readFileSync(file, "utf8"));
  const kept = readdirSync(cwd).filter((name) => name.endsWith(".age"));
  return {
    code,
    out,
    asked,
    summary,
    pauses: [...out.matchAll(/^paused (.*)$/gm)].map(([, minutes]) => Number(minutes)),
    outputs: Object.fromEntries(
      output
        .split("\n")
        .filter(Boolean)
        .map((l) => l.split(/=(.*)/s)),
    ),
    file: kept[0] && join(cwd, kept[0]),
    kept,
  };
}

/** What a site sends: something locked, and the receipt for it. */
function sent(over = {}, copy = randomBytes(5000)) {
  const receipt = {
    whole: true,
    made: "2026-12-25T03:23:45.678Z",
    version: "9.9.9",
    bytes: copy.length,
    sha256: createHash("sha256").update(copy).digest("hex"),
    accounts: 12,
    projects: 40,
    unreadable: 0,
    ...over,
  };
  return { body: Buffer.concat([copy, Buffer.from(JSON.stringify(receipt).padEnd(512))]) };
}

test("every night the copy is kept, without its receipt, and the run says what is in it", async () => {
  const copy = randomBytes(5000);
  const { code, asked, outputs, summary, kept, file } = await nightly(sent({}, copy));
  assert.equal(code, 0);
  assert.deepEqual(asked, [
    "GET /token?v=1&audience=aperture-backup bearer t",
    "POST /api/backup Bearer run-1",
  ]);
  assert.deepEqual(kept, ["aperture-2026-12-25-0323.age"]);
  assert.deepEqual(readFileSync(file), copy);
  assert.deepEqual(outputs, { file: kept[0], days: "8", wrong: "" });
  assert.match(
    summary,
    /^## Copy of 2026-12-25, 03:23 UTC\n\n\| \| \|\n\| --- \| --- \|\n\| Accounts/,
  );
  assert.match(summary, /\| Projects \| 40 \|[\s\S]*\| Kept until \| 2027-01-02 \|/);
});

test("one copy a week is kept for a month", async () => {
  const { outputs } = await nightly(sent({ made: "2026-12-27T03:23:45.678Z" }));
  assert.equal(outputs.days, "30");
});

test("a site that refuses is asked once, and the run says which number it has to know", async () => {
  const error = "This site makes no copies. Set it up first.";
  const { code, out, asked, kept, summary } = await nightly({ status: 404, body: { error } });
  assert.deepEqual([code, asked.length, kept], [1, 2, []]);
  const said = `${error} The number of this repository is 4711.`;
  assert.ok(out.includes(`::error::${said}`));
  assert.ok(summary.includes(said));
});

test("a site that is down is asked again, each time with a new token", async () => {
  const down = { status: 503, body: { error: "The database is resting." } };
  const back = await nightly(down, { status: 502, body: "<html>" }, sent());
  assert.deepEqual([back.code, back.pauses, back.kept.length], [0, [1, 4], 1]);
  assert.equal(new Set(back.asked.filter((line) => line.startsWith("POST"))).size, 3);

  const gone = await nightly(down);
  assert.deepEqual([gone.code, gone.pauses, gone.kept], [1, [1, 4, 10], []]);
  assert.match(gone.out, /::error::The database is resting\.\n/);
});

test("a copy that broke off or was changed on its way is not kept", async () => {
  const cut = sent();
  const short = await nightly({ body: cut.body.subarray(0, 3000) });
  assert.deepEqual([short.code, short.kept], [1, []]);
  assert.match(short.out, /::error::The copy broke off on its way\./);
  const other = await nightly(sent({ sha256: "0".repeat(64) }));
  assert.deepEqual([other.code, other.kept], [1, []]);
  assert.match(other.out, /::error::The copy did not arrive as it was sent\./);
});

test("a copy with something missing is kept, and turns the run red afterwards", async () => {
  const empty = await nightly(sent({ accounts: 0 }));
  assert.deepEqual([empty.code, empty.kept.length], [0, 1]);
  assert.match(empty.outputs.wrong, /There is no account in this copy/);
  assert.equal((await nightly(sent({ unreadable: 2 }))).outputs.wrong, "");
  const locked = await nightly(sent({ unreadable: 3 }));
  assert.match(locked.outputs.wrong, /could not open 3 saved values.*set KNOWN_UNREADABLE to 3/);
  // And the workflow has a step for it, after the one that keeps the copy.
  const [keeps, red] = [/uses: actions\/upload-artifact@/, /if: steps\.copy\.outputs\.wrong/];
  assert.ok(WORKFLOW.search(keeps) > 0 && WORKFLOW.search(keeps) < WORKFLOW.search(red));
});

const at = async (secret, work) => {
  process.env.BETTER_AUTH_SECRET = secret;
  return work();
};
const OLD = "the-secret-of-the-site-that-is-gone-0123456";
const NEW = "the-secret-of-the-site-that-comes-after-012";

test("a copy goes from one site through the night, the owner's check and back into another", async (t) => {
  const keyFile = join(folder, "key.txt");
  const made = await tool("key", keyFile);
  const key = made.out.trim().split("\n").at(-1);
  const secret = /^AGE-SECRET-KEY-PQ-1.*$/m.exec(readFileSync(keyFile, "utf8"))[0];
  assert.deepEqual([made.code, key], [0, await keyOf(secret)]);
  assert.ok(!made.out.includes(secret), "the secret half is shown nowhere");
  const again = await tool("key", keyFile);
  assert.deepEqual([again.code, /is there already/.test(again.out)], [1, true]);
  assert.ok(readFileSync(keyFile, "utf8").includes(secret));

  const [gone, next] = await Promise.all([emptyDatabase(), emptyDatabase()]);
  t.after(() => Promise.all([gone.close(), next.close()]));
  const large = "x".repeat(1_700_000);
  await at(OLD, async () => {
    for (const who of ["ann", "bob", "cem"]) {
      await gone.query(
        'insert into "user" (id, name, email, "emailVerified") values ($1, $1, $2, true)',
        [who, `${who}@example.test`],
      );
      await gone.query("insert into user_projects (id, user_id, name) values ($1, $2, $3)", [
        `p-${who}`,
        who,
        sealText(`Harbor of ${who}`),
      ]);
      await gone.query(
        "insert into project_workspaces (project_id, user_id, files) values ($1, $2, $3::jsonb)",
        [`p-${who}`, who, sealFiles({ "a.txt": large })],
      );
    }
  });

  const night = await at(OLD, () =>
    nightly(async (site) => ({
      body: await sentCopy(async () => ({ query: gone.query, release: () => undefined }), {
        version: "9.9.9",
        site,
        key,
      }),
    })),
  );
  assert.equal(night.code, 0, night.out);
  assert.ok(!readFileSync(night.file).includes("ann@example.test"));

  const good = await tool("check", night.file, "--key", keyFile);
  assert.equal(good.code, 0, good.out);
  assert.match(
    good.out,
    /^Copy of 20\d\d-\d\d-\d\d \d\d:\d\d UTC, from http:.*, version 9\.9\.9\.\n/,
  );
  assert.match(
    good.out,
    /It is whole\. .*: 3 accounts, 3 projects, 0 bots, 0 background jobs\.\n$/,
  );

  let sizes = [];
  const site = await serve(async (req, body) => {
    if (req.method === "GET")
      return { body: { pass: Buffer.from(await lockText(newPass(), key)).toString("base64") } };
    sizes.push(body.length);
    if (!passHolds(req.headers.authorization)) return { status: 401, body: { error: "No pass." } };
    return takeStep(body, next.inTransaction);
  });
  t.after(() => site.close());
  process.env.BETTER_AUTH_SECRET = NEW;
  const back = await tool("restore", night.file, "--key", keyFile, "--site", `${site.url}/app`);
  assert.equal(back.code, 0, back.out);
  assert.match(back.out, /All of it is in http:.*: 3 accounts, 3 projects,/);
  // Start, three times rows as two workspaces are too much for one step, end.
  assert.equal(sizes.length, 5);
  const rows = await next.query(
    "select p.name, w.files from user_projects p join project_workspaces w on w.project_id = p.id order by p.id",
    [],
  );
  assert.deepEqual(
    rows.map(({ name }) => openText(name)),
    ["Harbor of ann", "Harbor of bob", "Harbor of cem"],
  );

  // Somebody signed up meanwhile: nothing is removed before the owner says how many go.
  await next.query(
    `insert into "user" (id, name, email, "emailVerified") values ('new', 'New', 'n@example.test', true)`,
    [],
  );
  const second = await at(OLD, () =>
    nightly(async (from) => ({
      body: await sentCopy(async () => ({ query: gone.query, release: () => undefined }), {
        version: "9.9.9",
        site: from,
        key,
      }),
    })),
  );
  process.env.BETTER_AUTH_SECRET = NEW;
  const restore = ["restore", second.file, "--key", keyFile, "--site", site.url];
  const held = await tool(...restore);
  assert.deepEqual([held.code, /has 4 accounts already.*--replace 4\n$/.test(held.out)], [1, true]);
  assert.equal((await tool(...restore, "--replace", "4")).code, 0);
  assert.equal((await next.query('select id from "user"', [])).length, 3);
});

test("the tool says in words what is wrong, and does nothing then", async () => {
  const [mine, other] = [join(folder, "mine.txt"), join(folder, "other.txt")];
  const key = (await tool("key", mine)).out.trim().split("\n").at(-1);
  await tool("key", other);
  const copy = join(folder, "copy.age");
  writeFileSync(copy, await lockText("no copy at all", key));
  const says = async (words, ...args) => {
    const { code, out } = await tool(...args);
    assert.equal(code, 1);
    assert.match(out, words);
    assert.doesNotMatch(out, /\n +at /, "no stack");
  };
  await says(/There is no file/, "check", join(folder, "none.age"), "--key", mine);
  await says(/There is no key at .*Say where it is with --key/, "check", copy);
  await says(/locked for another key/, "check", copy, "--key", other);
  await says(/This copy is damaged/, "check", copy, "--key", mine);
  await says(/is no copy/, "check", mine, "--key", mine);
  await says(/no key for copies in it/, "check", copy, "--key", copy);
  await says(/^npm run -s backup/, "restore");
  await says(/--sight[\s\S]*npm run -s backup/, "restore", copy, "--sight", "x");
  await says(/^npm run -s backup/, "restore", copy, "--key", mine, "--replace", "all");
});
