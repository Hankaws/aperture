import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./site-watch.ts", import.meta.url));
const WELL = [200, { ok: true, version: "0.55.1", problems: [] }];
const SICK = [503, { ok: false, version: "0.55.1", problems: ["The database cannot be reached."] }];
const MINE = {
  number: 7,
  body: "<!-- aperture-site-watch -->\nThe live site (SITE) is not healthy: The database cannot be reached.\n\nSeen…",
};

async function serve(handle) {
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const [status, body, headers = {}] = handle(req, text && JSON.parse(text));
    res.writeHead(status, headers).end(typeof body === "string" ? body : JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

const PAGE = [200, '<head><link rel="modulepreload" href="/assets/index-1a.js"></head>'];
const SCRIPT_FILE = [200, "export {}", { "content-type": "text/javascript" }];

/**
 * Runs the script against a site that gives these answers in turn at /api/health, and a GitHub
 * with these issues open, in which SITE stands for the site's address.
 */
async function watch({
  answers,
  page = PAGE,
  file = SCRIPT_FILE,
  issues = [],
  github = true,
  refuses = false,
}) {
  let looks = 0;
  const calls = [];
  const site = await serve((req) => {
    if (req.url === "/") return page;
    if (req.url === "/assets/index-1a.js") return file;
    return answers[Math.min(looks++, answers.length - 1)] ?? WELL;
  });
  const api = await serve((req, body) => {
    calls.push({ call: `${req.method} ${req.url}`, body, auth: req.headers.authorization });
    if (refuses && req.method !== "GET") return [403, {}];
    const listed = JSON.stringify(issues).replaceAll("SITE", site.url);
    return [200, req.method === "GET" ? listed : { number: 8 }];
  });
  // Nothing listens there any more: that is a site nobody can reach.
  if (answers.length === 0) site.close();
  const { PATH } = process.env;
  const env = { PATH, APERTURE_SITE_URL: site.url, GITHUB_API_URL: api.url };
  if (github) Object.assign(env, { GITHUB_TOKEN: "t0", GITHUB_REPOSITORY: "o/r" });
  const args = ["--experimental-strip-types", "--no-warnings", SCRIPT, "--wait", "0"];
  const [code, out] = await new Promise((resolve) =>
    execFile(process.execPath, args, { env }, (error, stdout, stderr) =>
      resolve([error?.code ?? 0, stdout + stderr]),
    ),
  );
  site.close();
  api.close();
  return { code, out, looks, calls, wrote: calls.filter(({ call }) => !call.startsWith("GET")) };
}

test("a site that answers is left alone", async () => {
  const { code, looks, wrote, calls } = await watch({ answers: [WELL] });
  // Asked twice: the second answer says how long the database takes once the server is awake.
  assert.deepEqual([code, looks, wrote], [0, 2, []]);
  assert.match(
    calls[0].call,
    /^GET \/repos\/o\/r\/issues\?state=open&creator=github-actions%5Bbot%5D/,
  );
});

test("one bad answer is no outage", async () => {
  const { code, looks, wrote } = await watch({ answers: [SICK, SICK, WELL] });
  assert.deepEqual([code, looks, wrote], [0, 4, []]);
});

test("a site without its database gets one issue, with the problem and the guide", async () => {
  const { code, looks, wrote } = await watch({ answers: [SICK] });
  assert.deepEqual([code, looks, wrote.length], [0, 3, 1]);
  assert.equal(wrote[0].call, "POST /repos/o/r/issues");
  assert.equal(wrote[0].auth, "Bearer t0");
  assert.match(wrote[0].body.body, /is not healthy: The database cannot be reached\./);
  assert.match(wrote[0].body.body, /docs\/live-site\.md/);
  assert.ok(wrote[0].body.body.startsWith("<!-- aperture-site-watch -->"));
});

test("so do a site that is gone, and one with something else in its place", async () => {
  const gone = await watch({ answers: [] });
  assert.match(gone.wrote[0].body.body, /cannot be reached/);
  const other = await watch({ answers: [[200, "<html>Site not found</html>"]] });
  assert.match(other.wrote[0].body.body, /answered 200 at \/api\/health with no health report/);
});

test("an outage that lasts is not reported again", async () => {
  const { code, wrote } = await watch({ answers: [SICK], issues: [MINE] });
  assert.deepEqual([code, wrote], [0, []]);
});

test("another problem than the one the open issue is for is said in it", async () => {
  const gone = await watch({ answers: [], issues: [MINE] });
  assert.deepEqual(
    gone.wrote.map(({ call }) => call),
    ["PATCH /repos/o/r/issues/7", "POST /repos/o/r/issues/7/comments"],
  );
  assert.match(gone.wrote[0].body.body, /^<!-- aperture-site-watch -->\n.* cannot be reached\./);
  assert.equal(gone.wrote[0].body.state, undefined);
  assert.match(gone.wrote[1].body.body, /cannot be reached\.$/);
});

test("the issue closes once the site answers, and no other one does", async () => {
  const other = { number: 3, body: "A bug" };
  const pull = { ...MINE, number: 4, pull_request: {} };
  const { code, wrote } = await watch({ answers: [WELL], issues: [other, pull, MINE] });
  assert.equal(code, 0);
  assert.deepEqual(
    wrote.map(({ call }) => call),
    ["PATCH /repos/o/r/issues/7", "POST /repos/o/r/issues/7/comments"],
  );
  assert.equal(wrote[0].body.state, "closed");
});

test("an outage it cannot report fails the run", async () => {
  const { code, out } = await watch({ answers: [SICK], refuses: true });
  assert.equal(code, 2);
  assert.match(out, /cannot be reached[\s\S]*GitHub answered 403/);
});

test("by hand, without a token, it only looks", async () => {
  const sick = await watch({ answers: [SICK], github: false });
  assert.deepEqual([sick.code, sick.calls], [1, []]);
  assert.equal((await watch({ answers: [WELL], github: false })).code, 0);
});

const report = (database) => [200, { ok: true, version: "0.57.0", problems: [], database }];

test("it says how long the database takes once the server is awake", async () => {
  const old = "2026-08-14T09:30:00.000Z";
  const answers = [report({ ms: 900, since: old }), report({ ms: 14, since: old })];
  const { code, out, wrote } = await watch({ answers });
  assert.deepEqual([code, wrote], [0, []]);
  assert.match(out, /is up, and its database answers in 14 ms\./);
});

test("a site that came up with an empty new database is an outage, though it says it is well", async () => {
  const since = new Date(Date.now() - 20 * 60_000).toISOString();
  const { wrote } = await watch({ answers: [report({ ms: 9, since })] });
  assert.match(wrote[0].body.body, /has a new database, first used on .* are not in it\./);
});

test("a site whose copies stopped gets an issue, though it is up", async () => {
  const copied = (days) => ({
    ...WELL[1],
    copies: { last: new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10) },
  });
  assert.deepEqual((await watch({ answers: [[200, copied(1)]] })).wrote, []);
  const { wrote } = await watch({ answers: [[200, copied(5)]] });
  assert.match(wrote[0].body.body, /is up, but the last copy of its database is from 20/);
});

test("a site without its own files is an outage; a page without scripts is not", async () => {
  const blank = await watch({ answers: [WELL], file: [404, "Not found"] });
  assert.match(blank.wrote[0].body.body, /names a script it does not have: \/assets\/index-1a\.js/);
  // A host answers with its own page for a missing file: a script it is not.
  const html = await watch({
    answers: [WELL],
    file: [200, "<p>", { "content-type": "text/html" }],
  });
  assert.equal(html.wrote.length, 1);
  const gone = await watch({ answers: [WELL], page: [500, "Internal error"] });
  assert.match(gone.wrote[0].body.body, /The front page of the live site .* answered 500\./);
  assert.deepEqual((await watch({ answers: [WELL], page: [200, "<p>Hello"] })).wrote, []);
});
