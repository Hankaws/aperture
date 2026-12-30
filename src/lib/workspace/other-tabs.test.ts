import { test } from "node:test";
import assert from "node:assert/strict";
import { holdsMore, sameProject, takeIn, type SharedProject } from "./other-tabs.ts";
import type { ChatMessage, Checkpoint } from "./types.ts";

const project = (over: Partial<SharedProject> = {}): SharedProject => ({
  workspaceInstanceId: "one",
  projectId: null,
  revision: null,
  syncedHash: null,
  sentSaves: [],
  name: "harbor-api",
  files: { "a.ts": "1\n2\n3\n4\n5\n", "b.ts": "b\n" },
  dirtyPaths: [],
  messages: [],
  checkpoints: [],
  commits: [],
  copies: [],
  refusals: [],
  kept: [],
  github: null,
  ...over,
});
const said = (id: string, content = id): ChatMessage => ({
  id,
  role: "user",
  content,
  createdAt: 1,
});
const step = (id: string): Checkpoint => ({
  id,
  createdAt: 1,
  label: id,
  messageId: null,
  before: {},
});
const ids = (list: { id: string }[]) => list.map((row) => row.id).join();

test("what another tab did is taken in, and there is nothing to save", () => {
  const theirs = project({
    files: { "a.ts": "new\n", "c.ts": "c\n" },
    messages: [said("m1")],
    checkpoints: [step("s1")],
    dirtyPaths: ["a.ts"],
  });
  const { project: left, ahead, clashes } = takeIn(project(), project(), theirs);
  assert.deepEqual(left, theirs);
  assert.deepEqual([ahead, clashes], [false, []]);
});

test("what this tab did is not lost to one that only looked", () => {
  const mine = project({ files: { "a.ts": "mine\n" }, messages: [said("m1")] });
  const { project: left, ahead } = takeIn(project(), mine, project());
  assert.deepEqual(left, mine);
  assert.equal(ahead, true);
});

test("changes of both tabs come together, line by line", () => {
  const base = project({ messages: [said("m0")] });
  const mine = project({
    files: { "a.ts": "ONE\n2\n3\n4\n5\n", "b.ts": "b\n", "mine.ts": "" },
    messages: [said("m0"), said("mine")],
    dirtyPaths: ["a.ts"],
  });
  const theirs = project({
    files: { "a.ts": "1\n2\n3\n4\nFIVE\n", "b.ts": "B\n" },
    messages: [said("m0", "edited"), said("theirs")],
    dirtyPaths: ["b.ts"],
  });
  const { project: left, clashes, ahead } = takeIn(base, mine, theirs);
  assert.deepEqual(left.files, { "a.ts": "ONE\n2\n3\n4\nFIVE\n", "b.ts": "B\n", "mine.ts": "" });
  assert.deepEqual(
    left.messages.map((m) => m.content),
    ["edited", "theirs", "mine"],
  );
  assert.deepEqual(left.dirtyPaths, ["b.ts", "a.ts"]);
  assert.deepEqual([clashes, ahead], [[], true]);
});

test("the same lines changed in both: this tab's text stays, and the file is named", () => {
  const of = (text: string) => project({ files: { "a.ts": text } });
  const both = takeIn(of("1\n"), of("mine\n"), of("theirs\n"));
  assert.deepEqual([both.project.files, both.clashes], [{ "a.ts": "mine\n" }, ["a.ts"]]);
  const alike = takeIn(of("1\n"), of("same\n"), of("same\n"));
  assert.deepEqual([alike.clashes, alike.ahead], [[], false]);
});

test("a file removed in one tab goes, unless the other went on with it", () => {
  const base = project({ files: { "a.ts": "a", "b.ts": "b" } });
  const without = project({ files: { "b.ts": "b" }, dirtyPaths: [] });
  assert.deepEqual(takeIn(base, base, without).project.files, { "b.ts": "b" });
  assert.deepEqual(takeIn(base, without, base).project.files, { "b.ts": "b" });
  const changed = project({ files: { "a.ts": "more", "b.ts": "b" } });
  assert.equal(takeIn(base, changed, without).project.files["a.ts"], "more");
  assert.equal(takeIn(base, without, changed).project.files["a.ts"], "more");
});

test("a cleared chat stays cleared, and steps keep their order", () => {
  const base = project({
    messages: [said("m1"), said("m2")],
    checkpoints: [step("s1"), step("s2")],
  });
  const cleared = project({ messages: [], checkpoints: base.checkpoints });
  assert.equal(ids(takeIn(base, base, cleared).project.messages), "");
  assert.equal(ids(takeIn(base, cleared, base).project.messages), "");
  const asked = project({ messages: [...base.messages, said("m3")] });
  assert.equal(ids(takeIn(base, asked, cleared).project.messages), "m3");
  // Written again, a step is the last one.
  const again = project({ messages: base.messages, checkpoints: [step("s2"), step("s1")] });
  assert.equal(ids(takeIn(base, again, base).project.checkpoints), "s2,s1");
});

test("the newest saved version counts, and a save either tab sent is known to both", () => {
  const save = (baseRevision: number) => ({ projectId: "prj_1", baseRevision, hash: "h" });
  const at = (revision: number, syncedHash: string, sentSaves = [save(revision)]) =>
    project({ projectId: "prj_1", revision, syncedHash, sentSaves });
  const stand = (left: SharedProject) => [left.revision, left.syncedHash, left.sentSaves.length];
  assert.deepEqual(stand(takeIn(at(1, "x"), at(1, "x"), at(2, "y")).project), [2, "y", 2]);
  assert.deepEqual(stand(takeIn(at(1, "x"), at(3, "z"), at(2, "y")).project), [3, "z", 2]);
  // The other tab made it a project of the account: this one must not make a second.
  const bound = takeIn(project(), project(), at(1, "x")).project;
  assert.deepEqual([bound.projectId, bound.revision], ["prj_1", 1]);
});

test("tabs with different projects leave each other alone", () => {
  const one = { projectId: null, workspaceInstanceId: "one" };
  assert.equal(sameProject(one, { ...one, projectId: "prj_1" }), true);
  assert.equal(sameProject(one, { ...one, workspaceInstanceId: "two" }), false);
  const saved = { projectId: "prj_1", workspaceInstanceId: "one" };
  assert.equal(sameProject(saved, { ...saved, workspaceInstanceId: "two" }), true);
  assert.equal(sameProject(saved, { ...saved, projectId: "prj_2" }), false);
});

test("only work of its own is a reason to write over another project", () => {
  const base = project({ messages: [said("m1")] });
  // Saving it to the account, or looking at it, is no work.
  assert.equal(
    holdsMore(base, { ...base, projectId: "prj_1", revision: 2, dirtyPaths: ["a.ts"] }),
    false,
  );
  assert.equal(
    holdsMore(base, { ...base, files: { "b.ts": "b\n", "a.ts": base.files["a.ts"]! } }),
    false,
  );
  assert.equal(holdsMore(base, { ...base, files: { ...base.files, "a.ts": "typed" } }), true);
  assert.equal(holdsMore(base, { ...base, messages: [said("m1"), said("m2")] }), true);
  assert.equal(holdsMore(base, { ...base, workspaceInstanceId: "two" }), true);
});
