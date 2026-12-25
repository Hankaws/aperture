import assert from "node:assert/strict";
import { test } from "node:test";
import { LocalUserData, type KeyValueStore } from "../auth/local-user-data.ts";
import { PROJECT_GONE, TOO_MANY_PROJECTS } from "../projects/limits.ts";
import type { ProjectWorkspaceSaveResult } from "../projects/types.ts";
import { saveSignedOutWork } from "./signed-out-work.ts";
import { workspaceHash } from "./sync.ts";

const KEY = `${LocalUserData.SET_ASIDE_PREFIX}1`;
const DEMO = { "src/store.ts": "export {};" };
const demoHash = workspaceHash("harbor-api", DEMO);

function store(initial: Record<string, unknown>) {
  const map = new Map(
    Object.entries(initial).map(([key, value]) => [
      key,
      typeof value === "string" ? value : JSON.stringify(value),
    ]),
  );
  const local: KeyValueStore = {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
  return { local, map };
}

/** An account that answers each save in turn, and then takes the rest. */
function account(...answers: (ProjectWorkspaceSaveResult | Error)[]) {
  const made: string[] = [];
  const sent: { projectId: string; files: Record<string, string>; baseRevision: number }[] = [];
  return {
    made,
    sent,
    create: async (name: string) => {
      made.push(name);
      return { id: `prj_${made.length}`, name, createdAt: "", updatedAt: "" };
    },
    save: async (data: (typeof sent)[number]): Promise<ProjectWorkspaceSaveResult> => {
      sent.push(data);
      const answer = answers.shift() ?? { ok: true, revision: 2 };
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

const work = (more: Record<string, unknown> = {}) => ({
  name: "harbor-api",
  files: { ...DEMO, "made.ts": "while signed out" },
  projectId: null,
  ...more,
});

test("what was made signed out becomes a project of its own, and leaves the browser", async () => {
  const { local, map } = store({ [KEY]: work(), "aperture-workspace-v2": "the open project" });
  const { made, sent, ...ports } = account();
  assert.deepEqual(await saveSignedOutWork({ store: local, demoHash, ...ports }), [
    { name: "harbor-api", projectId: "prj_1", lostSecrets: false },
  ]);
  assert.deepEqual(made, ["harbor-api"]);
  assert.deepEqual(sent, [{ projectId: "prj_1", files: work().files, baseRevision: 1 }]);
  assert.deepEqual([...map], [["aperture-workspace-v2", "the open project"]]);
});

test("an untouched demo, and what is no project, goes without a word", async () => {
  const { local, map } = store({
    [KEY]: work({ files: DEMO }),
    [`${KEY}2`]: "not a project",
    [`${KEY}3`]: work({ files: {} }),
  });
  const { made, sent, ...ports } = account();
  assert.deepEqual(await saveSignedOutWork({ store: local, demoHash, ...ports }), []);
  assert.deepEqual([made, sent, map.size], [[], [], 0]);
});

test("secret files are not sent, and it says that they are lost", async () => {
  const files = { "a.ts": "x", ".env": "KEY=value" };
  const { sent, ...ports } = account();
  const { local } = store({ [KEY]: work({ files }) });
  const [saved] = await saveSignedOutWork({ store: local, demoHash, ...ports });
  assert.deepEqual(sent[0]?.files, { "a.ts": "x" });
  assert.deepEqual(saved, { name: "harbor-api", projectId: "prj_1", lostSecrets: true });
});

test("after a lost answer it stays, and the next try goes to the same project", async () => {
  const { local, map } = store({ [KEY]: work() });
  const theirs = { project: { id: "prj_1", name: "harbor-api", createdAt: "", updatedAt: "" } };
  const { made, sent, ...ports } = account(new Error("Failed to fetch"), {
    ok: false,
    conflict: true,
    workspace: { ...theirs, files: work().files, revision: 2 },
  });
  assert.deepEqual(await saveSignedOutWork({ store: local, demoHash, ...ports }), []);
  assert.equal(map.size, 1);
  // The save had arrived all the same: the project has moved on from its empty first version.
  const again = await saveSignedOutWork({ store: local, demoHash, ...ports });
  assert.deepEqual(again, [{ name: "harbor-api", projectId: "prj_1", lostSecrets: false }]);
  assert.deepEqual([made.length, sent.length, map.size], [1, 2, 0]);
});

test("a refusal is said and the work stays; a project deleted since is not made again", async () => {
  const full = "No space.";
  const { local, map } = store({ [KEY]: work() });
  const { made, ...ports } = account(
    { ok: false, error: full },
    { ok: false, error: PROJECT_GONE },
  );
  const run = (more = {}) => saveSignedOutWork({ store: local, demoHash, ...ports, ...more });
  const many = async () => Promise.reject(new Error(TOO_MANY_PROJECTS));
  assert.deepEqual(await run({ create: many }), [
    { name: "harbor-api", refused: TOO_MANY_PROJECTS },
  ]);
  assert.deepEqual(await run(), [{ name: "harbor-api", refused: full }]);
  assert.equal(map.size, 1);
  assert.deepEqual(await run(), []);
  assert.deepEqual([made.length, map.size], [1, 0]);

  const files = Object.fromEntries(Array.from({ length: 161 }, (_, i) => [`${i}.ts`, "x"]));
  local.setItem(KEY, JSON.stringify(work({ files })));
  const [tooMany] = await run();
  assert.match("refused" in tooMany! ? tooMany.refused : "", /^Too many files to save \(161;/);
  assert.deepEqual([made.length, map.size], [1, 1], "nothing was made for it");
});
