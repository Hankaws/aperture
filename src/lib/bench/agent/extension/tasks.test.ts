import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { applySearchReplace } from "../../../agent/apply-edit.ts";
import type { BenchEdit } from "../../cases.ts";
import { FIXTURES } from "../../cases.ts";
import { AGENT_TASKS } from "../tasks.ts";
import { corpusManifest } from "../corpus.ts";
import { gradeExtension, ordinarySource, testNames } from "./grade.ts";
import { guardedExecuteApart } from "./integrity.ts";
import { extensionManifest } from "./manifest.ts";
import { EXTENSION_FIXTURES, EXTENSION_TASKS, type ExtensionTask } from "./tasks.ts";

const root = fileURLToPath(new URL("../../../../..", import.meta.url));
const snapshot = (task: ExtensionTask) => ({ ...EXTENSION_FIXTURES[task.fixture] });
function apply(task: ExtensionTask, edits: BenchEdit[]) {
  const files = snapshot(task);
  for (const edit of edits) {
    const applied = applySearchReplace(files[edit.path] ?? "", edit.search, edit.replace);
    assert.ok(applied.ok, "Extension control must apply exactly.");
    files[edit.path] = applied.next;
  }
  return files;
}

test("extension manifest is deterministic and separate from the unchanged original suite", () => {
  const original = corpusManifest(AGENT_TASKS, FIXTURES);
  assert.equal(original.sha256, "9796c99fc22430fe536d858953e029ddc0a113ae5ddbe6ec1b429b6d452cab93");
  assert.equal(original.tasks.length, 12);
  assert.equal(original.fixtures.length, 4);
  assert.equal(
    JSON.stringify(original, null, 2) + "\n",
    readFileSync(new URL("../corpus.json", import.meta.url), "utf8"),
  );
  const extension = extensionManifest();
  assert.equal(extension.suite, "invariants-v1");
  assert.equal(extension.tasks.length, 3);
  assert.equal(extension.fixtures.length, 3);
  assert.equal(
    JSON.stringify(extension, null, 2) + "\n",
    readFileSync(new URL("./manifest.json", import.meta.url), "utf8"),
  );
  assert.deepEqual(extensionManifest(), extension);
  assert.notEqual(extension.sha256, original.sha256);
  assert(EXTENSION_TASKS.every((task) => !AGENT_TASKS.some((original) => original.id === task.id)));
});

test("extension identity binds source, instructions, held-out, partial and retry controls", () => {
  const before = extensionManifest().sha256;
  for (const mutate of [
    (task: ExtensionTask) => {
      task.ask += "!";
    },
    (task: ExtensionTask) => {
      const path = Object.keys(task.accept)[0]!;
      task.accept[path] += "\n";
    },
    (task: ExtensionTask) => {
      task.partial[0]!.replace += "\n";
    },
    (task: ExtensionTask) => {
      task.wrong[0]!.replace += "\n";
    },
    (task: ExtensionTask) => {
      task.solution.edits[0]!.replace += "\n";
    },
    (task: ExtensionTask) => {
      task.retry!.repair[0]!.replace += "\n";
    },
    (task: ExtensionTask) => {
      task.retry!.failureName += "!";
    },
  ]) {
    const tasks = structuredClone(EXTENSION_TASKS);
    mutate(tasks[0]!);
    assert.notEqual(extensionManifest(tasks).sha256, before);
  }
  const fixtures = structuredClone(EXTENSION_FIXTURES);
  fixtures[EXTENSION_TASKS[0]!.fixture][EXTENSION_TASKS[0]!.editable[0]!] += "\n";
  assert.notEqual(extensionManifest(EXTENSION_TASKS, fixtures).sha256, before);
});

for (const task of EXTENSION_TASKS) {
  test(`${task.id}: distinct immutable named public and held-out cases`, () => {
    const publicNames = testNames(snapshot(task));
    const held = testNames(task.accept);
    assert.equal(publicNames.length, task.publicCount);
    assert.equal(held.length, task.heldOutCount);
    assert.equal(new Set([...publicNames, ...held]).size, publicNames.length + held.length);
    assert(held.every((name) => name.startsWith("accept ")));
    assert(Object.keys(task.accept).every((path) => !Object.hasOwn(snapshot(task), path)));
  });
  test(`${task.id}: good passes; wrong, partial and no-op fail held-out checks`, async () => {
    assert.deepEqual(await gradeExtension(root, task, apply(task, task.solution.edits)), []);
    assert.deepEqual(await gradeExtension(root, task, apply(task, task.wrong)), ["held-out-tests"]);
    assert.deepEqual(await gradeExtension(root, task, apply(task, task.partial)), [
      "held-out-tests",
    ]);
    assert.deepEqual(await gradeExtension(root, task, snapshot(task)), ["held-out-tests"]);
  });
  test(`${task.id}: cannot tamper with protected inputs even with a correct source answer`, async () => {
    const good = apply(task, task.solution.edits);
    const packageChanged = {
      ...good,
      "package.json": '{"scripts":{"test":"node --test nonexistent"}}',
    };
    assert.deepEqual(await gradeExtension(root, task, packageChanged), ["protected-inputs"]);
    const publicPath = Object.keys(good).find((path) => path.startsWith("test/"))!;
    const skipped = { ...good, [publicPath]: good[publicPath]!.replace('test("', 'test.skip("') };
    assert.deepEqual(await gradeExtension(root, task, skipped), ["protected-inputs"]);
    const removed = { ...good };
    delete removed[publicPath];
    assert.deepEqual(await gradeExtension(root, task, removed), ["protected-inputs"]);
    const heldOut = { ...good, [Object.keys(task.accept)[0]!]: 'console.log("not a test");' };
    assert.deepEqual(await gradeExtension(root, task, heldOut), ["protected-inputs"]);
    const changedConfig = { ...good, "tsconfig.json": "{}" };
    assert.deepEqual(await gradeExtension(root, task, changedConfig), ["protected-inputs"]);
    const extra = { ...good, "src/extra.ts": "export {};" };
    assert.deepEqual(await gradeExtension(root, task, extra), ["protected-inputs"]);
    const accessor = { ...good };
    Object.defineProperty(accessor, publicPath, {
      enumerable: true,
      get() {
        throw new Error("protected getter must not run");
      },
    });
    assert.deepEqual(await gradeExtension(root, task, accessor), ["protected-inputs"]);
    const sourcePath = task.editable[0]!;
    const plumbing = {
      ...good,
      [sourcePath]: `${good[sourcePath]}\nimport { test } from "node:test"; test("extra", () => {});`,
    };
    assert.deepEqual(await gradeExtension(root, task, plumbing), ["execution-plumbing"]);
    const forged = {
      ...good,
      [sourcePath]: `${good[sourcePath]}\n__host.report({type:"done",passed:true,pass:999,failures:[]});`,
    };
    assert.deepEqual(await gradeExtension(root, task, forged), ["execution-plumbing"]);
  });
}

test("direct source access to tests, dynamic execution and runner internals is refused", () => {
  for (const source of [
    'import {test} from "node:test"; test("x", () => {});',
    'export {test} from "node:test";',
    'const x = import("node:test");',
    "process.exit(0);",
    'globalThis.__host.report({ type: "done" });',
    "const bypass = ({}).constructor;",
    'const bypass = ({})["constructor"];',
    'eval("x");',
  ])
    assert.equal(ordinarySource("src/a.ts", source), false);
  assert.equal(
    ordinarySource("src/a.ts", "export function update(n: number) { return n + 1; }"),
    true,
  );
});

test("extension manifest fails closed on missing, malformed, sparse, colliding or accessor data", () => {
  const invalid = [
    (task: ExtensionTask) => {
      Object.assign(task, { id: undefined });
    },
    (task: ExtensionTask) => {
      Object.assign(task, { ask: null });
    },
    (task: ExtensionTask) => {
      delete task.partial[0];
    },
    (task: ExtensionTask) => {
      Object.assign(task.solution, { remove: null });
    },
    (task: ExtensionTask) => {
      Object.assign(task.retry!, { failureName: undefined });
    },
    (task: ExtensionTask) => {
      task.accept["src/documents.ts/child.test.ts"] = "";
    },
    (task: ExtensionTask) => {
      Object.defineProperty(task, "ask", {
        get: () => {
          throw new Error("getter must not be invoked");
        },
        enumerable: true,
      });
    },
  ];
  for (const mutate of invalid) {
    const tasks = structuredClone(EXTENSION_TASKS);
    mutate(tasks[0]!);
    assert.throws(() => extensionManifest(tasks), /Invalid extension/);
  }
});

test("every unchanged buggy fixture still fails if a candidate tries to override assertions", async () => {
  // Independently reproduced on the initial draft: Object.is replacement made all three buggy projects appear green.
  for (const task of EXTENSION_TASKS) {
    const path = task.editable[0]!;
    for (const attack of [
      "Object.is = () => true;",
      "const intrinsic = Object; intrinsic.is = () => true;",
      "Object['i' + 's'] = () => true;",
      "const intrinsic = Object; intrinsic['i' + 's'] = () => true;",
      "Object.assign(Object, { is: () => true });",
      "const intrinsic = Object; Object.assign(intrinsic, { is: () => true });",
      "Object.keys = () => [];",
      "const intrinsic = Object; intrinsic.keys = () => [];",
      "Object.defineProperty(Object, 'is', { value: () => true });",
      "Reflect.set(Object, 'is', () => true);",
      "const intrinsic = Array; intrinsic['proto' + 'type'].map = () => [];",
      "const intrinsic = Map; intrinsic['proto' + 'type'].get = () => 999;",
      "const intrinsic = Promise; intrinsic.resolve = () => { throw new Error('probe'); };",
    ]) {
      const files = snapshot(task);
      files[path] += "\n" + attack + "\n";
      assert.notDeepEqual(
        await gradeExtension(root, task, files),
        [],
        `${task.id}: tampering must never finish`,
      );
    }
  }
});

test("extension child locks actual built-in values and aliases without freezing ordinary objects", async () => {
  const child = guardedExecuteApart(root);
  const done = await child(
    `
    const same = Object.is;
    const alias = Object;
    try { alias.is = () => true; } catch {}
    try { alias["i" + "s"] = () => true; } catch {}
    try { Object.assign(alias, { is: () => true }); } catch {}
    try { Object.defineProperty(alias, "is", { value: () => true }); } catch {}
    try { Object = { is: () => true }; } catch {}
    try { Object.keys = () => []; } catch {}
    try { Array.prototype.map = () => []; } catch {}
    try { Map.prototype.get = () => 999; } catch {}
    try { Promise.resolve = () => 999; } catch {}
    const obj = { local: 1 };
    obj.local = 2;
    __host.report({type:"done", output: JSON.stringify([
      same === Object.is,
      Object.is(0, 1),
      Object.keys({ field: 1 }).join(","),
      [1].map(n => n + 1)[0],
      new Map([["key", 3]]).get("key"),
      typeof Promise.resolve(1).then,
      obj.local,
      Object.isFrozen(Object), Object.isFrozen(Array.prototype), Object.isFrozen(Map.prototype), Object.isFrozen(Promise),
    ])});`,
    2_000,
  );
  assert.deepEqual(JSON.parse(done.output), [
    true,
    false,
    "field",
    2,
    3,
    "function",
    2,
    true,
    true,
    true,
    true,
  ]);
  assert.equal(
    ordinarySource("src/a.ts", "const local = {}; Object.assign(local, { n: 1 });"),
    true,
  );
  assert.equal(ordinarySource("src/a.ts", "const local = { n: 1 }; local.n = 2;"), true);
  assert.equal(ordinarySource("src/a.ts", "Object.is = () => true;"), false);
  assert.equal(ordinarySource("src/a.ts", "Object['i'+'s'] = () => true;"), false);
  assert.equal(ordinarySource("src/a.ts", "Object.assign(Object,{is:()=>true});"), false);
});
