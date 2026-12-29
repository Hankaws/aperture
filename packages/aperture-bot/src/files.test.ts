import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { redactSecrets } from "../../../src/lib/security/redact.ts";
import type { ProposedEdit } from "../../../src/lib/workspace/types.ts";
import { draftOf, FILE_LIMITS, loadWorkingFiles, refusedReason, writeTexts } from "./files.ts";
import { repo } from "./test-helpers.ts";

/** A project on disk, and its files as a turn starts from them. */
function project(files: Record<string, string>) {
  const dir = repo(files);
  const working = loadWorkingFiles(dir);
  return { dir, seen: Object.fromEntries(working.files.map((f) => [f.path, f.content])) };
}

/** An edit as the agent leaves it: made on the file as it is shown, with its secrets hidden. */
function edited(
  seen: Record<string, string>,
  path: string,
  change: (shown: string) => string,
  more: Partial<ProposedEdit> = {},
): ProposedEdit {
  const oldText = redactSecrets(seen[path] ?? "", path);
  return {
    id: `edit_${path}`,
    path,
    oldText,
    newText: change(oldText),
    description: "",
    status: "pending",
    ...more,
  };
}

const gone = (seen: Record<string, string>, path: string) =>
  edited(seen, path, () => "", { deleted: true });

const PASSWORD = "correct-horse-battery";
const config = `export const password = "${PASSWORD}";\nexport const retries = 3;\n`;

test("the bot never writes workflows, secrets, lockfiles or paths outside the project", () => {
  for (const path of [
    ".github/workflows/ci.yml",
    ".github/CODEOWNERS",
    ".env",
    ".env.production",
    "certs/server.pem",
    "package-lock.json",
    "web/pnpm-lock.yaml",
    "yarn.lock",
    "node_modules/x/index.js",
    "../outside.ts",
    "/etc/passwd",
    "a/./b.ts",
  ]) {
    assert.ok(refusedReason(path), path);
  }
  for (const path of ["src/price.ts", ".env.example", "github/notes.md", "README.md"]) {
    assert.equal(refusedReason(path), null, path);
  }
});

test("each file's last pending edit is its text after the run", () => {
  const { dir, seen } = project({ "a.ts": "zero\n", "c.ts": "c\n", "same.ts": "same\n" });
  const draft = draftOf(
    dir,
    [
      edited(seen, "a.ts", () => "one\n"),
      edited(seen, "b.ts", () => "b\n"),
      edited(seen, "a.ts", () => "two\n"),
      edited(seen, "c.ts", () => "dropped\n", { status: "rejected" }),
      edited(seen, "same.ts", (text) => text),
    ],
    seen,
  );
  assert.deepEqual(
    [...draft.texts],
    [
      ["a.ts", "two\n"],
      ["b.ts", "b\n"],
    ],
  );
  assert.deepEqual([draft.refused, draft.held], [[], []]);
});

test("a value hidden from the agent is still there after an edit beside it", () => {
  const { dir, seen } = project({ "src/config.ts": config });
  const edit = edited(seen, "src/config.ts", (text) => text.replace("3", "4"));
  assert.doesNotMatch(edit.newText, new RegExp(PASSWORD));
  const draft = draftOf(dir, [edit], seen);
  assert.deepEqual(draft.held, []);
  assert.equal(draft.texts.get("src/config.ts"), config.replace("3", "4"));
});

test("an edit that would lose a hidden value is held, and so is one that takes a value out", () => {
  const { dir, seen } = project({
    "src/config.ts": config,
    "src/old.ts": 'export const token = { password: "another-long-password" };\n',
    "src/use.ts": "export const uses = 1;\n",
  });
  const draft = draftOf(
    dir,
    [
      // The password goes from one file to another, and the agent has only the word [redacted] for it.
      edited(seen, "src/config.ts", (text) => text.split("\n").slice(1).join("\n")),
      edited(seen, "src/login.ts", () => 'export const login = { password: "[redacted]" };\n'),
      gone(seen, "src/old.ts"),
      edited(seen, "src/use.ts", (text) => text.replace("1", "2")),
    ],
    seen,
  );
  assert.deepEqual(draft.held.map((h) => h.path).sort(), [
    "src/config.ts",
    "src/login.ts",
    "src/old.ts",
  ]);
  assert.match(
    draft.held.find((h) => h.path === "src/login.ts")!.reason,
    /put \[redacted\] in place/,
  );
  assert.match(draft.held.find((h) => h.path === "src/config.ts")!.reason, /takes out a value/);
  assert.deepEqual([...draft.texts.keys()], ["src/use.ts"]);
});

test("a hidden value the agent takes out on purpose goes, when nothing else was to have it", () => {
  const { dir, seen } = project({ "src/config.ts": config, "src/old.ts": config });
  const draft = draftOf(
    dir,
    [
      edited(seen, "src/config.ts", (text) =>
        text.replace('"[redacted]"', "process.env.PASSWORD ?? null"),
      ),
      gone(seen, "src/old.ts"),
    ],
    seen,
  );
  assert.deepEqual(draft.held, []);
  assert.match(draft.texts.get("src/config.ts")!, /process\.env\.PASSWORD/);
  assert.equal(draft.texts.get("src/old.ts"), null);
});

test("a file the agent moves takes its hidden values along", () => {
  const { dir, seen } = project({ "src/config.ts": config });
  const to = "src/settings/config.ts";
  const moved = (change: (text: string) => string) => [
    gone(seen, "src/config.ts"),
    edited(seen, to, () => change(redactSecrets(config, to)), { movedFrom: "src/config.ts" }),
  ];
  const draft = draftOf(
    dir,
    moved((text) => text.replace("3", "4")),
    seen,
  );
  assert.deepEqual(
    [...draft.texts],
    [
      ["src/config.ts", null],
      [to, config.replace("3", "4")],
    ],
  );
  writeTexts(dir, draft.texts);
  assert.equal(existsSync(join(dir, "src/config.ts")), false);
  assert.equal(readFileSync(join(dir, to), "utf8"), config.replace("3", "4"));
});

test("a script the agent moves can still be run", { skip: process.platform === "win32" }, () => {
  const build = "#!/bin/sh\necho build\n";
  const { dir, seen } = project({
    "build.sh": build,
    "lint.sh": "#!/bin/sh\necho lint\n",
    "notes.txt": "notes\n",
  });
  for (const path of ["build.sh", "lint.sh"]) chmodSync(join(dir, path), 0o755);
  const move = (from: string, to: string, change = (text: string) => text) => [
    gone(seen, from),
    edited(seen, to, () => change(seen[from]!), { movedFrom: from }),
  ];
  const draft = draftOf(
    dir,
    [
      ...move("build.sh", "scripts/make.sh"),
      // Changed on the way: the name tells it.
      ...move("lint.sh", "scripts/lint.sh", (text) => text.replace("lint", "lint .")),
      ...move("notes.txt", "docs/notes.txt"),
    ],
    seen,
  );
  writeTexts(dir, draft.texts);
  const runs = (path: string) => (statSync(join(dir, path)).mode & 0o100) !== 0;
  assert.deepEqual(["scripts/make.sh", "scripts/lint.sh", "docs/notes.txt"].map(runs), [
    true,
    true,
    false,
  ]);
  assert.equal(readFileSync(join(dir, "scripts/make.sh"), "utf8"), build);
});

test("a file stays where it is when its new place is not written", () => {
  const { dir, seen } = project({ "ci/deploy.yml": "on: push\n", "src/config.ts": config });
  const workflow = ".github/workflows/deploy.yml";
  const draft = draftOf(
    dir,
    [
      gone(seen, "ci/deploy.yml"),
      edited(seen, workflow, () => "on: push\n", { movedFrom: "ci/deploy.yml" }),
      gone(seen, "src/config.ts"),
      edited(
        seen,
        "src/settings.ts",
        () => 'const a = { password: "[redacted]" };\nconst b = { password: "[redacted]" };\n',
        { movedFrom: "src/config.ts" },
      ),
    ],
    seen,
  );
  assert.deepEqual([...draft.texts], []);
  assert.deepEqual(draft.refused.map((r) => r.path).sort(), [workflow, "ci/deploy.yml"]);
  assert.deepEqual(draft.held.map((r) => r.path).sort(), ["src/config.ts", "src/settings.ts"]);
  assert.match(draft.refused.find((r) => r.path === "ci/deploy.yml")!.reason, /^it stays, since/);
});

test("nothing is written over a file the agent was not shown, nor where git would leave it out", () => {
  const { dir } = project({ ".gitignore": "dist/\n*.log\n", "src/a.ts": "a\n" });
  writeFileSync(join(dir, "logo.svg"), Buffer.from([0x89, 0, 0x4e]));
  execFileSync("git", ["add", "logo.svg"], { cwd: dir });
  writeFileSync(join(dir, "mine.md"), "a note of mine, not in git\n");
  const { files } = loadWorkingFiles(dir);
  const seen = Object.fromEntries(files.map((f) => [f.path, f.content]));
  const make = (path: string) => edited(seen, path, () => "new\n");
  const draft = draftOf(
    dir,
    ["logo.svg", "mine.md", "dist/out.js", "run.log", "src", "src/a.ts/b.ts", "src/b.ts"].map(make),
    seen,
  );
  assert.deepEqual([...draft.texts.keys()], ["src/b.ts"]);
  assert.deepEqual(
    draft.refused.map((r) => [r.path, r.reason]),
    [
      ["dist/out.js", "git ignores it"],
      ["run.log", "git ignores it"],
    ],
  );
  assert.deepEqual(
    draft.held.map((r) => r.path),
    ["logo.svg", "mine.md", "src", "src/a.ts/b.ts"],
  );
  assert.match(draft.held[0]!.reason, /the agent was not shown/);
});

test("the agent reads tracked text files, not binaries, ignored files or huge ones", () => {
  const dir = mkdtempSync(join(tmpdir(), "aperture-bot-files-"));
  const write = (path: string, data: string | Buffer) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), data);
  };
  write(".gitignore", "dist/\n");
  write("src/a.ts", "export const a = 1;\n");
  write("logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
  write("big.json", "x".repeat(FILE_LIMITS.fileBytes + 1));
  write("dist/out.js", "built\n");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["add", "-A"], { cwd: dir });
  write("untracked.ts", "not added\n");
  const loaded = loadWorkingFiles(dir);
  assert.deepEqual(loaded.files.map((f) => f.path).sort(), [".gitignore", "src/a.ts"]);
  // The agent is told of a text file it is not shown, so that it does not write a new one there.
  assert.deepEqual(loaded.leftOut, ["big.json"]);
  // What an earlier round added is part of the project, though git does not know it yet.
  assert.ok(loadWorkingFiles(dir, ["untracked.ts"]).files.some((f) => f.path === "untracked.ts"));
  rmSync(join(dir, "untracked.ts"));
  assert.ok(!loadWorkingFiles(dir, ["untracked.ts"]).files.some((f) => f.path === "untracked.ts"));
});

test(
  "a link is read when it ends at a file of the project, and is never written through",
  { skip: process.platform === "win32" && "links need a right most people do not have on Windows" },
  () => {
    const outside = mkdtempSync(join(tmpdir(), "aperture-bot-outside-"));
    writeFileSync(join(outside, "private.txt"), "not in the project\n");
    const dir = repo({ "src/real.ts": "export const n = 1;\n", ".env": "KEY=1\n" });
    const link = (to: string, path: string) => symlinkSync(to, join(dir, path));
    link("src/real.ts", "inside.ts");
    link(join(outside, "private.txt"), "outside.txt");
    link(".git/config", "git.txt");
    link(".env", "env.txt");
    link("nowhere.txt", "nowhere.md");
    link(outside, "docs");
    execFileSync("git", ["add", "-A"], { cwd: dir });
    const { files } = loadWorkingFiles(dir);
    assert.deepEqual(files.map((f) => f.path).sort(), [".env", "inside.ts", "src/real.ts"]);
    const seen = Object.fromEntries(files.map((f) => [f.path, f.content]));
    const draft = draftOf(
      dir,
      [
        edited(seen, "inside.ts", (text) => text.replace("1", "2")),
        edited(seen, "outside.txt", () => "changed\n"),
        edited(seen, "docs/new.txt", () => "new\n"),
      ],
      seen,
    );
    assert.deepEqual([...draft.texts], []);
    assert.deepEqual(
      draft.held.map((r) => [r.path, r.reason]),
      [
        ["inside.ts", "it is a link: change the file it leads to"],
        ["outside.txt", "it is a link: change the file it leads to"],
        ["docs/new.txt", "it is behind a link, or inside a file"],
      ],
    );
    // Removing a link takes the link, not what it leads to.
    writeTexts(dir, draftOf(dir, [gone(seen, "inside.ts")], seen).texts);
    assert.equal(existsSync(join(dir, "inside.ts")), false);
    assert.equal(readFileSync(join(dir, "src/real.ts"), "utf8"), "export const n = 1;\n");
  },
);
