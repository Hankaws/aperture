import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { healthReport } from "../health.ts";
import { sandboxEnv } from "../sandbox/policy.ts";
import { visitorCookieHeader } from "../auth/visitor.ts";
import { safeNext } from "../github/oauth.ts";
import { COPIED } from "../backup/tables.ts";

/**
 * Phase 8.1: the security and privacy promises on /security, /privacy and in SECURITY.md, held as
 * offline checks of the source and of pure functions. Each one names the promise it keeps.
 * docs/phase-8-production-readiness.md lists what this does not cover.
 */
const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(root + path, "utf8");

function sourceFiles(dir: string): string[] {
  return readdirSync(root + dir, { recursive: true, encoding: "utf8" })
    .map((file) => `${dir}/${file.replaceAll("\\", "/")}`)
    .filter((file) => /\.(?:ts|tsx)$/.test(file) && !file.includes(".test."));
}

test("the deployed app may be framed only by itself and Grok, and files are never sniffed", () => {
  const config = read("vite.config.ts");
  const csp = /"Content-Security-Policy":\s*"([^"]+)"/.exec(config)?.[1];
  assert.ok(csp, "vite.config.ts sets Content-Security-Policy for the deployment");
  const ancestors = csp!.split(";").find((part) => part.trim().startsWith("frame-ancestors"));
  assert.ok(ancestors, "the policy names who may frame the app");
  const allowed = ancestors!.trim().split(/\s+/).slice(1).sort();
  assert.deepEqual(allowed, [
    "'self'",
    "https://*.grok-sandbox.com",
    "https://*.grok.com",
    "https://grok-sandbox.com",
    "https://grok.com",
  ]);
  assert.match(config, /"X-Content-Type-Options": "nosniff"/);
  assert.match(config, /"Referrer-Policy": "strict-origin-when-cross-origin"/);
  // Without continue, the header route ends routing and no page reaches the server.
  assert.match(config, /continue: true/);
});

test("the browser's permissions are off, except what the app uses, and that for this site alone", () => {
  const policy = /"Permissions-Policy": "([^"]+)"/.exec(read("vite.config.ts"))?.[1];
  assert.ok(policy, "vite.config.ts sets Permissions-Policy for the deployment");
  const allowed = new Map(
    policy!.split(",").map((part) => part.trim().split("=") as [string, string]),
  );
  const source = sourceFiles("src").map(read).join("\n");
  // A feature that is off for the page stops its button too: speech recognition then says "not-allowed".
  const uses: [string, RegExp][] = [
    ["camera", /getUserMedia\([^)]*\bvideo\b/],
    ["microphone", /\bSpeechRecognition\b|getUserMedia\([^)]*\baudio\b/],
    ["geolocation", /\.geolocation\b/],
  ];
  assert.deepEqual([...allowed.keys()].sort(), uses.map(([feature]) => feature).sort());
  for (const [feature, pattern] of uses)
    assert.equal(allowed.get(feature), pattern.test(source) ? "(self)" : "()", feature);
});

test("frames that show or run a project's page stay script-only, with an opaque origin", () => {
  const frames: string[] = [];
  for (const file of sourceFiles("src")) {
    const text = read(file);
    for (const match of text.matchAll(/<iframe\s[\s\S]*?(?:\/>|>)/g)) {
      // A comment or a pattern that names `<iframe srcdoc>` is not a frame.
      if (!/\b(?:title|srcDoc|src)=/.test(match[0])) continue;
      frames.push(`${file}: ${match[0]}`);
      assert.match(
        match[0],
        /sandbox="allow-scripts"/,
        `${file} frames a page without a script-only sandbox`,
      );
    }
    for (const match of text.matchAll(/setAttribute\("sandbox",\s*"([^"]*)"\)/g)) {
      frames.push(`${file}: ${match[0]}`);
      assert.equal(match[1], "allow-scripts", file);
    }
  }
  assert.ok(
    frames.length >= 4,
    `expected the preview, render check, visual proof and runner frames, found ${frames.length}`,
  );
  for (const frame of frames) {
    assert.doesNotMatch(frame, /allow-same-origin|allow-top-navigation|allow-popups|allow-forms/);
  }
});

test("a server verify run gets a closed environment", () => {
  assert.deepEqual(Object.keys(sandboxEnv()).sort(), [
    "CI",
    "NODE_ENV",
    "NPM_CONFIG_AUDIT",
    "NPM_CONFIG_FUND",
  ]);
});

test("cookies that identify a browser are HttpOnly and SameSite=Lax", () => {
  const visitor = visitorCookieHeader("00000000-0000-4000-8000-000000000000", true);
  assert.match(visitor, /HttpOnly/);
  assert.match(visitor, /SameSite=Lax/);
  assert.match(visitor, /Secure/);
  const cookies = read("src/lib/auth/cookies.ts");
  assert.match(cookies, /secure: true, sameSite: "lax"/);
  assert.match(cookies, /__Host-grok-auth/);
  assert.match(read("src/lib/github/oauth.ts"), /"HttpOnly"/);
});

test("the health page answers with its known fields only", () => {
  const { body } = healthReport({
    version: "0.0.0",
    commit: null,
    database: { source: "neon", applied: ["0001_auth.sql"], since: null, ms: 1 },
    saved: null,
    copies: null,
    shipped: ["/migrations/0001_auth.sql"],
  });
  assert.deepEqual(Object.keys(body).sort(), [
    "commit",
    "database",
    "migrations",
    "ok",
    "problems",
    "version",
  ]);
  assert.deepEqual(Object.keys(body.database).sort(), ["ms", "reachable", "since", "source"]);
});

test("a nightly copy leaves sign-ins, tokens and saved keys behind", () => {
  const left = (table: string) => Object.keys(COPIED.find((t) => t.table === table)?.without ?? {});
  for (const column of ["accessToken", "refreshToken", "idToken"]) {
    assert.ok(left("account").includes(column), `account.${column} stays out of a copy`);
  }
  for (const column of ["grok_key", "openai_key", "github_token", "mcp_json"]) {
    assert.ok(
      left("user_settings").includes(column),
      `user_settings.${column} stays out of a copy`,
    );
  }
  const copied = COPIED.flatMap((t) => t.columns.map((c) => `${t.table}.${c}`));
  assert.ok(!copied.some((c) => c.startsWith("session.")), "sign-in sessions are not copied");
});

test("GitHub connect returns only to a path on this site", () => {
  for (const bad of [
    "https://evil.example/",
    "//evil.example",
    "/\\evil.example",
    "javascript:alert(1)",
  ]) {
    assert.equal(safeNext(bad), "/bot", bad);
  }
  assert.equal(safeNext("/check?pr=1"), "/check?pr=1");
});

test("putting a copy back is refused unless the site is closed for it", () => {
  const restore = read("src/routes/api/restore.ts");
  assert.match(restore, /siteClosed\(\) === "restore"/);
  assert.match(restore, /passHolds\(request\.headers\.get\("authorization"\)\)/);
  assert.match(
    read("src/lib/site-closed.ts"),
    /export const SITE_CLOSED: boolean \| "restore" = false;/,
  );
});

test("the site counts nothing that says who, and honours Do Not Track", () => {
  const sql = read("migrations/0024_event_counts.sql");
  const columns = [...sql.matchAll(/^\s+(\w+)\s+(?:date|text|integer)\b/gm)]
    .map((m) => m[1])
    .sort();
  assert.deepEqual(columns, ["day", "event", "n"]);
  const counter = read("src/lib/count-once.ts");
  assert.match(counter, /doNotTrack/);
  assert.match(counter, /globalPrivacyControl/);
});

test("no environment file or private key is committed", () => {
  const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n");
  const bad = tracked.filter(
    (file) =>
      /(^|\/)\.env(\..+)?$/.test(file) ||
      /\.(?:pem|p12|pfx)$/.test(file) ||
      /(^|\/)id_(?:rsa|ed25519)$/.test(file),
  );
  assert.deepEqual(bad, []);
});

test("workflows may only read the repository unless they say why they need more", () => {
  const dir = ".github/workflows/";
  for (const name of readdirSync(root + dir)) {
    const text = read(dir + name);
    assert.doesNotMatch(
      text,
      /pull_request_target/,
      `${name} runs pull request code with the base repository's token`,
    );
    assert.match(text, /^permissions:\n/m, `${name} does not set its permissions`);
    assert.doesNotMatch(text, /permissions: write-all/, `${name} grants every permission`);
    if (/^\s+pull_request:/m.test(text)) {
      assert.match(
        text,
        /^permissions:\n {2}contents: read/m,
        `${name} runs on pull requests and does not start from read-only permissions`,
      );
    }
  }
});

test("Paddle checkout is not part of the app", async () => {
  const { existsSync } = await import("node:fs");
  const { join } = await import("node:path");
  const root = join(import.meta.dirname, "../../..");
  for (const path of [
    "src/lib/billing/paddle.server.ts",
    "src/routes/api/billing/webhook.ts",
    "src/routes/billing/pay.tsx",
  ]) {
    assert.equal(existsSync(join(root, path)), false, path);
  }
});
