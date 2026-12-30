import { test } from "node:test";
import assert from "node:assert/strict";
import { holdsMore, KnownSaves, sameProject, takeIn, type SharedProject } from "./other-tabs.ts";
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

test("the order in which a project's parts are written says nothing", () => {
  const theirs = project({ files: { "b.ts": "b\n", "a.ts": "new\n" }, messages: [said("m1")] });
  const turned = Object.fromEntries(Object.entries(theirs).reverse()) as SharedProject;
  assert.equal(takeIn(project(), project(), turned).ahead, false);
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

/** A tab of the browser: it takes in a save by what both sides had last, as the editor does. */
function tab() {
  const saves = new KnownSaves();
  const read = (text: string) => {
    const { saves: _, ...shape } = JSON.parse(text);
    return shape as SharedProject;
  };
  return {
    now: project(),
    save(id: string) {
      const text = saves.write(this.now, id);
      saves.add(text);
      return text;
    },
    open(text: string) {
      this.now = read(text);
      saves.add(text);
    },
    hears(text: string) {
      const base = read(saves.sharedWith(text) ?? "null");
      const { project: left, ahead } = takeIn(base, this.now, read(text));
      this.now = left;
      saves.add(text);
      return ahead;
    },
  };
}

test("a save made before the last one was heard of takes nothing back", () => {
  const [one, two] = [tab(), tab()];
  two.open(one.save("a0"));
  // The first tab starts a run and saves twice. The second one, which has heard of neither, saves too.
  one.now = { ...one.now, messages: [said("m1")] };
  one.save("a1");
  one.now = { ...one.now, messages: [said("m1"), said("m2")] };
  const newest = one.save("a2");
  two.now = { ...two.now, files: { ...two.now.files, "b.ts": "typed\n" } };
  const late = two.save("b1");
  assert.equal(one.hears(late), true, "it has something the other does not");
  assert.deepEqual([ids(one.now.messages), one.now.files["b.ts"]], ["m1,m2", "typed\n"]);
  // Whichever of the two the browser kept, both tabs end up with all of it.
  const third = tab();
  third.open(newest);
  two.hears(one.save("a3"));
  assert.deepEqual(two.now.messages, one.now.messages);
  assert.equal(two.now.files["b.ts"], "typed\n");
  // What is removed by a tab that did know is removed.
  two.now = { ...two.now, messages: [] };
  const cleared = two.save("b2");
  assert.equal(one.hears(cleared), false);
  assert.equal(third.hears(cleared), false);
  assert.deepEqual([one.now.messages, third.now.messages], [[], []]);
});

test("a save of an older version, which names none, is told from the last one", () => {
  const one = tab();
  one.now = { ...one.now, messages: [said("m1")] };
  one.save("a0");
  assert.equal(one.hears(JSON.stringify(project())), false);
  assert.deepEqual(one.now.messages, []);
});
