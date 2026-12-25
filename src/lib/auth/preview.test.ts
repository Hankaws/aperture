import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  GROK_ISSUER_DEFAULT,
  isLoopback,
  PREVIEW_ALLOWED_HOSTS,
  PREVIEW_CLIENT_ID_DEFAULT,
  previewClientId,
  previewClientSecret,
  trustedOrigins,
} from "./preview.ts";

const ID_KEY = "GROK_PREVIEW_CLIENT_ID";
const SECRET_KEY = "GROK_PREVIEW_CLIENT_SECRET";

function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
  const previous: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) {
    previous[key] = process.env[key];
    const next = vars[key];
    if (next === undefined) delete process.env[key];
    else process.env[key] = next;
  }
  try {
    fn();
  } finally {
    for (const key of Object.keys(previous)) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("the preview client id defaults to grok_preview and is overridable", () => {
  withEnv({ [ID_KEY]: undefined }, () => {
    assert.equal(previewClientId(), PREVIEW_CLIENT_ID_DEFAULT);
    assert.equal(PREVIEW_CLIENT_ID_DEFAULT, "grok_preview");
  });
  withEnv({ [ID_KEY]: "  custom-preview-id  " }, () => {
    assert.equal(previewClientId(), "custom-preview-id");
  });
  withEnv({ [ID_KEY]: "   " }, () => {
    assert.equal(previewClientId(), PREVIEW_CLIENT_ID_DEFAULT);
  });
});

test("preview sign-in is off when the secret is unset, and does not throw", () => {
  withEnv({ [SECRET_KEY]: undefined }, () => {
    assert.equal(previewClientSecret(), undefined);
  });
  withEnv({ [SECRET_KEY]: "   " }, () => {
    assert.equal(previewClientSecret(), undefined);
  });
});

test("the preview secret is read from the environment", () => {
  withEnv({ [SECRET_KEY]: "  test-preview-secret-not-real  " }, () => {
    assert.equal(previewClientSecret(), "test-preview-secret-not-real");
  });
});

test("the preview issuer and allowed hosts stay sandbox-only", () => {
  assert.equal(GROK_ISSUER_DEFAULT, "https://auth.grok.me");
  assert.deepEqual(PREVIEW_ALLOWED_HOSTS, ["*.grok-sandbox.com"]);
});

test("a site with a public address trusts that one; a local server, every name of this machine", () => {
  for (const site of ["https://app.example.com", "http://10.0.0.5:8080", "https://localhost.dev"])
    assert.deepEqual(trustedOrigins(site), [site]);
  const local = ["http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080"];
  assert.deepEqual(trustedOrigins("http://127.0.0.1:8096"), ["http://127.0.0.1:8096", ...local]);
  const anywhere = trustedOrigins(undefined);
  for (const origin of [...local, "*.grok-sandbox.com", "https://*.grok-sandbox.com"])
    assert.ok(anywhere.includes(origin), origin);
});

test("only this machine's own names are loopback", () => {
  for (const url of ["http://localhost", "https://127.0.0.1:1", "http://[::1]:8080/x"])
    assert.equal(isLoopback(url), true, url);
  for (const url of [undefined, "", "localhost", "https://localhost.example.com", "http://[::2]"])
    assert.equal(isLoopback(url), false, String(url));
});

// SHA-256 of the previously hard-coded preview client secret, so the test can
// fail if that literal returns without storing the secret itself.
const FORBIDDEN_SECRET_SHA256 = "69f433c5bff54c3c510a602294f435b80b1d4ca4b909aab7537990a61107aaae";

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".vercel",
  ".nitro",
  ".output",
  "dist",
  "coverage",
  "data",
  ".pglite",
  "attachments",
  "artifacts",
]);

const TOKEN = /[A-Za-z0-9+/=_-]{16,}/g;

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function repoRoot(): string {
  return dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    let stat;
    try {
      stat = statSync(path);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      yield* walk(path);
      continue;
    }
    if (!stat.isFile() || stat.size === 0 || stat.size > 5_000_000) continue;
    yield path;
  }
}

test("the previously hard-coded preview secret does not reappear in the tree", () => {
  const root = repoRoot();
  const hits: string[] = [];
  for (const path of walk(root)) {
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    if (text.includes("\0")) continue;
    const seen = new Set<string>();
    for (const match of text.matchAll(TOKEN)) {
      const token = match[0];
      if (seen.has(token)) continue;
      seen.add(token);
      if (sha256(token) === FORBIDDEN_SECRET_SHA256) {
        hits.push(relative(root, path));
        break;
      }
    }
  }
  assert.deepEqual(hits, [], "forbidden preview secret literal found in source");
});
