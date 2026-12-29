import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { quickly } from "../test-helpers.ts";
import { foundOr, readAndCheck, workOn, type PublicCheckResult } from "./public-pull.server.ts";

/**
 * /check's reader (`readAndCheck`) against GitHub as a stub: what it asks for, and what it makes
 * of what GitHub answers. Nothing here reaches the network. Each test uses its own pull request
 * number, as a result is kept for ten minutes per pull request.
 */

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;
const realFetch = globalThis.fetch;
const calls: Array<{ url: string; auth: string | null }> = [];

function serve(route: Route) {
  calls.length = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({ url, auth: headers.get("authorization") });
    return route(url, init);
  }) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

const notHere = () => new Response("Not Found", { status: 404 });
const pull = (number: number) => ({ owner: "acme", repo: "app", number });
/** Without an account, and with one whose token GitHub's API is asked with. */
const CALLERS = [null, "token-for-api"];

const CLEAN_DIFF = `diff --git a/src/sum.ts b/src/sum.ts
new file mode 100644
--- /dev/null
+++ b/src/sum.ts
@@ -0,0 +1,3 @@
+export function sum(a: number, b: number): number {
+  return a + b;
+}
`;

const BROKEN_DIFF = `diff --git a/src/sum.ts b/src/sum.ts
new file mode 100644
--- /dev/null
+++ b/src/sum.ts
@@ -0,0 +1,3 @@
+export function sum(a: number, b: number: number {
+  return a + ;
+}
`;

test("a public pull request that parses is clear, with its files mapped to their diffs", async () => {
  serve((url) => (url.endsWith("/pull/7.diff") ? new Response(CLEAN_DIFF) : notHere()));
  const result = await readAndCheck(pull(7), null);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.verdict, "clear");
  assert.deepEqual(result.pull, {
    owner: "acme",
    repo: "app",
    number: 7,
    title: "Pull request #7",
    author: "",
    agent: null,
    state: null,
    changedFiles: 1,
  });
  assert.deepEqual(
    result.rows.map((row) => [row.id, row.status]),
    [
      ["parse", "pass"],
      ["imports", "pass"],
      ["types", "skip"],
      ["tests", "skip"],
      ["safety", "pass"],
    ],
  );
  const file = result.map?.[0]?.files[0];
  assert.equal(file?.path, "src/sum.ts");
  assert.match(
    file?.link ?? "",
    /^https:\/\/github\.com\/acme\/app\/pull\/7\/files#diff-[0-9a-f]{64}$/,
  );
  // GitHub's own CI could not be read: said so, never claimed.
  assert.match(result.ci, /couldn't be read from GitHub\. Aperture didn't run those checks\./);
  // Files at the head are read from the pull request's own ref.
  assert.ok(
    calls.some((c) =>
      c.url.startsWith("https://raw.githubusercontent.com/acme/app/refs/pull/7/head/"),
    ),
  );
});

test("a file that does not parse makes the result red", async () => {
  serve((url) => (url.endsWith("/pull/8.diff") ? new Response(BROKEN_DIFF) : notHere()));
  const result = await readAndCheck(pull(8), null);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.rows.find((row) => row.id === "parse")?.status, "fail");
  assert.notEqual(result.verdict, "clear");
});

test("a pull request GitHub does not show publicly is said to be missing, and how to check a private one", async () => {
  serve(notHere);
  for (const token of CALLERS)
    assert.deepEqual(await readAndCheck(pull(9), token), {
      ok: false,
      error:
        "GitHub shows no public pull request #9 in acme/app. Private repositories cannot be checked here: add Agent Check to them instead.",
    });
});

test("a private repository is not checked here with an account that can see it either", async () => {
  // GitHub's API shows it with that account's token; anyone else hears that there is none.
  serve((url, init) => {
    if (!new Headers(init?.headers).has("authorization")) return notHere();
    if (url === "https://api.github.com/repos/acme/app") return Response.json({ private: true });
    if (url === "https://api.github.com/repos/acme/app/pulls/16") return new Response(CLEAN_DIFF);
    return notHere();
  });
  for (const token of ["token-for-api", null])
    assert.deepEqual(await readAndCheck(pull(16), token), {
      ok: false,
      error:
        "GitHub shows no public pull request #16 in acme/app. Private repositories cannot be checked here: add Agent Check to them instead.",
    });
  const read = calls.filter((call) => call.auth && call.url.includes("/pulls/"));
  assert.deepEqual(read, [], "nothing of it was read with the token");
});

test("GitHub's hourly limit is marked as limited, for the caller to word", async () => {
  serve((url) =>
    url.startsWith("https://api.github.com/")
      ? new Response("rate limited", { status: 403, headers: { "x-ratelimit-remaining": "0" } })
      : new Response("busy", { status: 503 }),
  );
  for (const token of CALLERS) {
    const result = await readAndCheck(pull(10), token);
    assert.equal(result.ok ? null : result.limited, true);
  }
});

test("a diff bigger than the page reads is refused, not read", async () => {
  serve((url) =>
    url.endsWith("/pull/11.diff")
      ? new Response("x", { headers: { "content-length": String(9_000_000) } })
      : notHere(),
  );
  const result = await readAndCheck(pull(11), null);
  assert.deepEqual(result, {
    ok: false,
    error:
      "This pull request's diff is too big to read here. Agent Check reads any size in the repository's own CI.",
  });
});

test("GitHub out of reach says to try again", async () => {
  serve(() => {
    throw new TypeError("fetch failed");
  });
  for (const token of CALLERS)
    assert.deepEqual(await readAndCheck(pull(12), token), {
      ok: false,
      error: "Could not read that pull request from GitHub. Try again in a moment.",
    });
});

test("when the diff host refuses, the API's diff is read instead, with the token only on the API", async () => {
  serve((url) => {
    if (url.endsWith("/pull/13.diff")) return new Response("busy", { status: 503 });
    if (url === "https://api.github.com/repos/acme/app") return Response.json({ private: false });
    if (url === "https://api.github.com/repos/acme/app/pulls/13") return new Response(CLEAN_DIFF);
    return notHere();
  });
  const result = await readAndCheck(pull(13), "token-for-api");
  assert.equal(result.ok, true);
  for (const call of calls) {
    if (call.url.startsWith("https://api.github.com/"))
      assert.equal(call.auth, "Bearer token-for-api", call.url);
    else assert.equal(call.auth, null, `the token went to ${call.url}`);
  }
});

test("a result is kept: asking again within ten minutes does not read GitHub again", async () => {
  serve((url) => (url.endsWith("/pull/14.diff") ? new Response(CLEAN_DIFF) : notHere()));
  const first = await foundOr(pull(14), () => readAndCheck(pull(14), null));
  const asked = calls.length;
  assert.ok(asked > 0);
  const again = await foundOr({ owner: "ACME", repo: "App", number: 14 }, () =>
    assert.fail("checked again"),
  );
  assert.equal(again, first);
  assert.equal(calls.length, asked);
});

test("many who open the same link at once share one check, and none another's failure", async () => {
  serve((url) => (url.endsWith("/pull/17.diff") ? new Response(CLEAN_DIFF) : notHere()));
  let checks = 0;
  const open = (answer: () => Promise<PublicCheckResult>) =>
    foundOr(pull(17), async () => {
      checks++;
      return answer();
    });
  const refused: PublicCheckResult = { ok: false, error: "Too many", limited: true };
  // The first has met a limit of their own.
  const [first, second] = await Promise.all([
    open(async () => refused),
    open(() => readAndCheck(pull(17), null)),
  ]);
  assert.equal(first, refused);
  assert.equal(second.ok, true);
  assert.equal(checks, 2);

  serve((url) => (url.endsWith("/pull/18.diff") ? new Response(CLEAN_DIFF) : notHere()));
  checks = 0;
  const all = await Promise.all(
    Array.from({ length: 50 }, () =>
      foundOr(pull(18), () => {
        checks++;
        return readAndCheck(pull(18), null);
      }),
    ),
  );
  assert.equal(checks, 1);
  assert.ok(all.every((result) => result.ok));
  assert.equal(calls.filter(({ url }) => url.endsWith("/pull/18.diff")).length, 1);
});

test("a file is read up to the page's limit, whatever it says of its size", async () => {
  let sent = 0;
  let ended = false;
  const endless = () =>
    new ReadableStream({
      pull(controller) {
        sent += 100_000;
        controller.enqueue(new Uint8Array(100_000).fill(32));
      },
      cancel() {
        ended = true;
      },
    });
  serve((url) => {
    if (url.endsWith("/pull/15.diff"))
      return new Response(
        CLEAN_DIFF.replace("new file mode 100644\n--- /dev/null", "--- a/src/sum.ts"),
      );
    if (url.endsWith("/src/sum.ts"))
      return new Response(endless(), { headers: { "content-length": "900" } });
    return notHere();
  });
  const result = await readAndCheck(pull(15), null);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.notChecked, ["src/sum.ts"]);
  assert.ok(ended && sent <= 1_300_000, `${sent} bytes`);
});

function busy(ms: number): void {
  const until = performance.now() + ms;
  while (performance.now() < until);
}

test("one that takes too long to check is said to be, and the next has its own time", () => {
  const work = workOn(1_000);
  assert.equal(
    work(() => "read"),
    "read",
  );
  quickly(() => assert.throws(() => work(() => busy(60_000)), /takes too long to check here/));
  assert.throws(() => work(() => "more"), /takes too long to check here/);
  assert.equal(
    workOn(5_000)(() => "read"),
    "read",
  );
});

test("all of them together get a part of every minute", () => {
  workOn()(() => busy(60));
  assert.throws(
    () => workOn(5_000, 50)(() => "read"),
    /Many pull requests are being checked here right now/,
  );
  assert.equal(
    workOn(5_000, 60_000)(() => "read"),
    "read",
  );
});
