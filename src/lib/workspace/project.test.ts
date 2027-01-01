import assert from "node:assert/strict";
import test from "node:test";
import {
  chatTarget,
  couldBeFreshDemo,
  isProjectTalk,
  projectFace,
  projectOpen,
  replaceWords,
  repoSlugOk,
  type ProjectFaceInput,
} from "./project.ts";

function input(over: Partial<ProjectFaceInput> = {}): ProjectFaceInput {
  return {
    name: "harbor-api",
    github: null,
    messages: [],
    commits: [],
    started: false,
    sameFiles: true,
    ...over,
  };
}

test("an untouched demo is not a project yet", () => {
  const row = input();
  assert.equal(couldBeFreshDemo(row), true);
  assert.deepEqual(projectFace(row), { fresh: true, label: null, repo: null });
  assert.equal(chatTarget(projectFace(row)), "own");
});

test("a GitHub repository is the project, and chat goes there", () => {
  const row = input({ github: { owner: "acme", repo: "api" } });
  assert.equal(couldBeFreshDemo(row), false);
  assert.deepEqual(projectFace(row), { fresh: false, label: "acme/api", repo: "acme/api" });
  assert.equal(chatTarget(projectFace(row)), "project");
});

test("edited demo files are a project named harbor-api", () => {
  const next = projectFace(input({ sameFiles: false }));
  assert.equal(next.fresh, false);
  assert.equal(next.label, "harbor-api");
  assert.equal(next.repo, null);
});

test("choosing the demo leaves the empty start", () => {
  const next = projectFace(input({ started: true }));
  assert.equal(next.fresh, false);
  assert.equal(next.label, "harbor-api");
  assert.equal(next.repo, null);
});

test("a message or a commit is enough to leave the empty start", () => {
  assert.equal(projectFace(input({ messages: [{}] })).fresh, false);
  assert.equal(projectFace(input({ commits: [{}] })).fresh, false);
  assert.equal(couldBeFreshDemo(input({ messages: [{}] })), false);
});

test("a local folder keeps its name, and chat stays personal", () => {
  const next = projectFace(input({ name: "notes", started: true, sameFiles: false }));
  assert.deepEqual(next, { fresh: false, label: "notes", repo: null });
  assert.equal(chatTarget(next), "own");
});

test("the project thread is a talk flag, and nothing else", () => {
  assert.equal(isProjectTalk("?talk=true"), true);
  assert.equal(isProjectTalk("talk=1"), true);
  assert.equal(isProjectTalk(""), false);
  assert.equal(isProjectTalk("?repo=acme/api"), false);
  assert.equal(isProjectTalk("?talk=yes"), false);
});

test("a link does not fetch a repository until it is confirmed", () => {
  const fresh = { fresh: true, label: null, repo: null };
  const repo = { label: "acme/api", repo: "acme/api" };
  assert.deepEqual(projectOpen(fresh, repo, true), { kind: "confirm", next: "acme/api" });
  assert.deepEqual(projectOpen(fresh, repo), { kind: "open" });
  assert.deepEqual(projectOpen({ fresh: false, label: "acme/api", repo: "acme/api" }, repo, true), {
    kind: "keep",
  });
});

test("the same GitHub repository stays open", () => {
  const current = { fresh: false, label: "acme/api", repo: "acme/api" };
  assert.deepEqual(projectOpen(current, { label: "acme/api", repo: "acme/api" }), { kind: "keep" });
  assert.deepEqual(
    projectOpen({ fresh: true, label: null, repo: null }, { label: "acme/api", repo: "acme/api" }),
    {
      kind: "open",
    },
  );
});

test("a different repository, or a folder, asks before it replaces the project", () => {
  assert.deepEqual(
    projectOpen(
      { fresh: false, label: "acme/api", repo: "acme/api" },
      { label: "other/app", repo: "other/app" },
    ),
    { kind: "ask", current: "acme/api", next: "other/app" },
  );
  assert.deepEqual(
    projectOpen({ fresh: false, label: "notes", repo: null }, { label: "photos", repo: null }),
    {
      kind: "ask",
      current: "notes",
      next: "photos",
    },
  );
  assert.equal(repoSlugOk("acme/api"), true);
  assert.equal(repoSlugOk("acme/api/tree"), false);
  assert.equal(repoSlugOk(""), false);
});

test("same files do not make a differently named workspace fresh", () => {
  assert.equal(projectFace(input({ name: "notes" })).fresh, false);
});

test("before another project takes its place, the person reads who still has the open one", () => {
  const open = { current: "acme/api", next: "photos", thread: false, secrets: false };
  const talked = { ...open, thread: true };
  assert.equal(
    replaceWords(open, "account"),
    "acme/api is open. Opening photos replaces it here. It stays in your account.",
  );
  assert.match(replaceWords(talked, "account"), /It stays in your account, without the thread\.$/);
  assert.match(
    replaceWords({ ...talked, secrets: true }, "account"),
    /, without the thread and its secret files, such as \.env\.$/,
  );
  assert.match(
    replaceWords({ ...open, secrets: true }, "account"),
    /It stays in your account, without its secret files, such as \.env\.$/,
  );
  assert.equal(
    replaceWords(talked, "earlier"),
    "acme/api is open. Opening photos replaces it here. It stays in this browser. The Open project menu lists the last three.",
  );
  assert.match(
    replaceWords({ ...open, secrets: true }, "earlier"),
    /It stays in this browser, without its secret files, such as \.env\. The Open/,
  );
  assert.match(
    replaceWords(open, "browser"),
    / Your changes are only in this browser, so they go\.$/,
  );
  assert.match(
    replaceWords(talked, "unsaved"),
    / Your last changes and the thread are not in your account, so they go\.$/,
  );
});

test("until the account has answered, the person reads no more than is known", () => {
  const open = { current: "photos", next: "photos", thread: true, secrets: true };
  const opening = "photos is open. Opening this folder replaces it.";
  assert.equal(replaceWords(open, null), opening);
  assert.equal(replaceWords(open, null, true), `${opening} Your last changes are being saved…`);
  assert.equal(replaceWords(open, "unknown"), `${opening} The thread here goes.`);
  assert.equal(replaceWords({ ...open, thread: false }, "unknown"), opening);
});
