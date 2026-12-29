import assert from "node:assert/strict";
import { test } from "node:test";
import {
  blobModes,
  changesSince,
  cleanGithubToken,
  fileStamp,
  modeReader,
  sendable,
  stampFiles,
  stampsAfterSend,
  waitingToSend,
} from "./roundtrip.ts";

test("changesSince reports edits, new files, and deletions", () => {
  const files = { "a.ts": "one", "b.ts": "two" };
  const stamps = stampFiles(files);
  const next = { "a.ts": "one", "b.ts": "changed", "c.ts": "new" };
  const changes = changesSince(stamps, next);
  assert.deepEqual(
    changes.map((c) => c.path),
    ["b.ts", "c.ts"],
  );
  assert.deepEqual(changesSince(stampFiles(next), next), []);
  const deleted = changesSince(stamps, { "a.ts": "one" });
  assert.equal(
    deleted.some((c) => c.path === "b.ts" && "deleted" in c),
    true,
  );
});

test("fileStamp changes when the text changes", () => {
  assert.notEqual(fileStamp("a"), fileStamp("b"));
  assert.equal(fileStamp("a"), fileStamp("a"));
});

test("cleanGithubToken keeps a token and drops anything else", () => {
  assert.equal(cleanGithubToken("github_pat_" + "a".repeat(20)), "github_pat_" + "a".repeat(20));
  assert.equal(cleanGithubToken("  ghp_" + "b".repeat(20) + "  "), "ghp_" + "b".repeat(20));
  assert.equal(cleanGithubToken("not a token"), null);
  assert.equal(cleanGithubToken("short"), null);
  assert.equal(cleanGithubToken("ghp_has-a-dash-and-more-padding"), null);
});

test("blobModes keeps executables and symlinks, and nothing else", () => {
  const modes = blobModes([
    { path: "startup.sh", mode: "100755", type: "blob" },
    { path: "link", mode: "120000", type: "blob" },
    { path: "src/a.ts", mode: "100644", type: "blob" },
    { path: "vendor/lib", mode: "160000", type: "commit" },
    { path: "src", mode: "040000", type: "tree" },
  ]);
  assert.deepEqual(
    [...modes],
    [
      ["startup.sh", "100755"],
      ["link", "120000"],
    ],
  );
  assert.equal(blobModes(null).size, 0);
  assert.equal(blobModes({ message: "Not Found" }).size, 0);
});

test("a file that moved keeps the mode of the one it was", () => {
  const listed = [
    { path: "build.sh", mode: "100755", type: "blob", sha: "a1" },
    { path: "lint.sh", mode: "100755", type: "blob", sha: "b2" },
    { path: "latest", mode: "120000", type: "blob", sha: "c3" },
    { path: "stay.sh", mode: "100755", type: "blob", sha: "d4" },
    { path: "tools/lint.sh", mode: "100644", type: "blob", sha: "e5" },
  ];
  const deleted = (path: string) => ({ path, deleted: true as const });
  const written = (path: string) => ({ path, content: "" });
  const mode = modeReader(listed, [
    ...["build.sh", "lint.sh", "latest"].map(deleted),
    ...["scripts/make.sh", "scripts/lint.sh", "docs/latest", "stay.sh"].map(written),
  ]);
  // Told by its content, whatever it is called now.
  assert.equal(mode("scripts/make.sh", "a1"), "100755");
  assert.equal(mode("docs/latest", "c3"), "120000");
  // Changed on the way: a script is told by its name, and a link is not, since it could be a file now.
  assert.equal(mode("scripts/lint.sh", "f6"), "100755");
  assert.equal(mode("docs/latest", "f6"), "100644");
  // What was there before keeps its own mode, and a copy of a file that stays is a new file.
  assert.equal(mode("stay.sh", "f6"), "100755");
  assert.equal(mode("tools/lint.sh", "f6"), "100644");
  assert.equal(mode("copy.sh", "d4"), "100644");
  assert.equal(modeReader(null, [])("a.ts", "a1"), "100644");
});

test("Composer's lessons stay out of a send unless they are ticked in", () => {
  const changes = [
    { path: ".aperture/lessons.md", content: "# Lessons" },
    { path: "src/a.ts", content: "a" },
  ];
  assert.deepEqual(sendable(changes, { includeLessons: false }), {
    send: [changes[1]],
    held: [changes[0]],
    secrets: [],
  });
  assert.deepEqual(sendable(changes, { includeLessons: true }), {
    send: changes,
    held: [],
    secrets: [],
  });
});

test("secret files are never sent, whatever is ticked; deleting one is", () => {
  const changes = [
    { path: ".env", content: "OPENAI_API_KEY=sk-real" },
    { path: "server/.env.production", content: "DATABASE_URL=postgres://u:p@h/db" },
    { path: "certs/server.key", content: "-----BEGIN PRIVATE KEY-----" },
    { path: ".env.example", content: "OPENAI_API_KEY=" },
    { path: "src/a.ts", content: "a" },
    { path: ".env.local", deleted: true as const },
  ];
  for (const includeLessons of [false, true]) {
    const { send, held, secrets } = sendable(changes, { includeLessons });
    assert.deepEqual(
      send.map((c) => c.path),
      [".env.example", "src/a.ts", ".env.local"],
    );
    assert.deepEqual(held, []);
    assert.deepEqual(
      secrets.map((c) => c.path),
      [".env", "server/.env.production", "certs/server.key"],
    );
  }
  // Unsent, a secret file still differs from the repository after a send.
  const stamps = stampFiles({ "src/a.ts": "old" });
  const files = { "src/a.ts": "new", ".env": "KEY=1" };
  const next = stampsAfterSend(
    stamps,
    sendable(changesSince(stamps, files), { includeLessons: false }).send,
  );
  assert.deepEqual(
    changesSince(next, files).map((c) => c.path),
    [".env"],
  );
});

test("after a send only what was sent counts as in the repository", () => {
  const stamps = stampFiles({
    "src/a.ts": "old",
    "src/gone.ts": "x",
    ".aperture/lessons.md": "old lessons",
  });
  const files = { "src/a.ts": "new", ".aperture/lessons.md": "new lessons" };
  const sent = sendable(changesSince(stamps, files), { includeLessons: false }).send;
  const next = stampsAfterSend(stamps, sent);
  // The sent edit and deletion are recorded; the held-back lessons still differ.
  assert.deepEqual(
    changesSince(next, files).map((change) => change.path),
    [".aperture/lessons.md"],
  );
  assert.equal(next["src/gone.ts"], undefined);
});

test("only what was changed here and can be sent waits to be sent", () => {
  const stamps = stampFiles({
    "src/a.ts": "a\n",
    "src/b.ts": "b\n",
    "old.ts": "old\n",
    ".env": "K=1\n",
  });
  const files = { "src/a.ts": "a2\n", "src/b.ts": "b\n", "new.ts": "new\n", ".env": "K=2\n" };
  const touched = ["src/a.ts", "src/a.ts", "src/b.ts", "new.ts", "old.ts", "gone.ts", ".env"];
  // b.ts is back as it was, gone.ts came and went, and .env stays here.
  assert.deepEqual(waitingToSend(stamps, files, touched), ["src/a.ts", "new.ts", "old.ts"]);
  const sent = stampsAfterSend(stamps, changesSince(stamps, files));
  assert.deepEqual(waitingToSend(sent, files, touched), []);
});
