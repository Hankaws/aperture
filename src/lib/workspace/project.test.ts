import assert from "node:assert/strict";
import test from "node:test";
import { chatTarget, couldBeFreshDemo, isProjectTalk, projectFace, type ProjectFaceInput } from "./project.ts";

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

test("same files do not make a differently named workspace fresh", () => {
  assert.equal(projectFace(input({ name: "notes" })).fresh, false);
});
