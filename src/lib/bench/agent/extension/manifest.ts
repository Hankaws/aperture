/** Separate versioned identity including extension-only controls and replay steps.
 * This never prints fixture, instruction, edit or held-out source text. */
import { createHash } from "node:crypto";
import { EXTENSION_FIXTURES, EXTENSION_TASKS, type ExtensionTask } from "./tasks.ts";
import type { BenchEdit } from "../../cases.ts";

const SUITE = "invariants-v1";
const SCHEMA = 1;
type Files = Readonly<Record<string, string>>;
type Fixtures = Readonly<Record<string, Files>>;
const id = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const hash = (kind: string, value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(["aperture-agent-extension", SUITE, SCHEMA, kind, value]), "utf8")
    .digest("hex");
/** Reject malformed runtime data before JSON can strip fields or serialize holes. */
function plain<T>(value: T): T {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw new Error("Invalid extension data object.");
  for (const key of Reflect.ownKeys(value)) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !property || !property.enumerable || !("value" in property))
      throw new Error("Invalid extension data field.");
  }
  return value;
}
function dense<T>(items: readonly T[]): readonly T[] {
  if (!Array.isArray(items)) throw new Error("Invalid extension data array.");
  const copy: T[] = [];
  for (let i = 0; i < items.length; i++) {
    const property = Object.getOwnPropertyDescriptor(items, String(i));
    if (!property || !("value" in property)) throw new Error("Invalid extension data element.");
    copy.push(property.value as T);
  }
  return copy;
}
function canonical(path: string): string {
  if (
    typeof path !== "string" ||
    !path ||
    path.includes("\\") ||
    path.includes(":") ||
    [...path].some((character) => character.charCodeAt(0) < 32) ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new Error("Invalid extension path.");
  return path;
}
const collides = (a: string, b: string) =>
  a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
function entries(files: Files): Array<[string, string]> {
  const keys = Object.keys(plain(files)).sort().map(canonical);
  if (keys.some((path, i) => keys.slice(0, i).some((other) => collides(path, other))))
    throw new Error("Invalid extension file collision.");
  return keys.map((path) => {
    const text = files[path];
    if (typeof text !== "string") throw new Error("Invalid extension file text.");
    return [path, text];
  });
}
const changes = (edits: readonly BenchEdit[]) =>
  dense(edits).map((edit) => {
    plain(edit);
    if (typeof edit.search !== "string" || typeof edit.replace !== "string")
      throw new Error("Invalid extension edit text.");
    return [canonical(edit.path), edit.search, edit.replace];
  });
const paths = (value: readonly string[] | undefined) =>
  value === undefined ? null : dense(value).map(canonical);

export function extensionManifest(
  tasks: readonly ExtensionTask[] = EXTENSION_TASKS,
  fixtures: Fixtures = EXTENSION_FIXTURES,
) {
  const fixtureRows = Object.keys(plain(fixtures))
    .sort()
    .map((name) => {
      if (!id.test(name)) throw new Error("Invalid extension fixture identity.");
      const files = fixtures[name]!;
      const source = entries(files);
      if (!source.length) throw new Error("Invalid extension fixture data.");
      return { id: name, sha256: hash("fixture", [name, source]) };
    });
  const seen = new Set<string>();
  const taskRows = dense(tasks).map((task) => {
    plain(task);
    const fixture = fixtureRows.find((row) => row.id === task.fixture);
    const files = fixtures[task.fixture];
    if (
      !fixture ||
      !files ||
      typeof task.id !== "string" ||
      typeof task.fixture !== "string" ||
      !id.test(task.id) ||
      seen.has(task.id) ||
      typeof task.ask !== "string"
    )
      throw new Error("Invalid extension task identity.");
    seen.add(task.id);
    const editable = dense(task.editable).map(canonical);
    const heldOut = entries(task.accept);
    plain(task.solution);
    const removed = paths(task.removed);
    const removedBySolution = paths(task.solution.remove);
    if (task.retry !== undefined) {
      plain(task.retry);
      if (typeof task.retry.failureName !== "string" || !task.retry.failureName)
        throw new Error("Invalid extension retry name.");
    }
    if (
      !editable.length ||
      new Set(editable).size !== editable.length ||
      editable.some((path) => !path.startsWith("src/") || !Object.hasOwn(files, path)) ||
      !heldOut.length ||
      heldOut.some(
        ([path]) =>
          !path.startsWith("test/") ||
          !path.endsWith(".test.ts") ||
          Object.keys(files).some((other) => collides(path, other)),
      ) ||
      !Number.isSafeInteger(task.publicCount) ||
      task.publicCount <= 0 ||
      !Number.isSafeInteger(task.heldOutCount) ||
      task.heldOutCount <= 0
    )
      throw new Error("Invalid extension task evidence.");
    const editSets = [
      task.solution.edits,
      task.wrong,
      task.partial,
      ...(task.retry ? [task.retry.first, task.retry.repair] : []),
    ];
    if (
      editSets.some(
        (edits) =>
          !dense(edits).length || changes(edits).some(([path]) => !editable.includes(path!)),
      ) ||
      removedBySolution?.length ||
      removed?.length
    )
      throw new Error("Invalid extension task control.");
    return {
      id: task.id,
      fixture: task.fixture,
      sha256: hash("task", {
        id: task.id,
        fixture: task.fixture,
        fixtureSha256: fixture.sha256,
        ask: task.ask,
        editable,
        publicCount: task.publicCount,
        heldOutCount: task.heldOutCount,
        accept: heldOut,
        removed,
        solution: { edits: changes(task.solution.edits), remove: removedBySolution },
        wrong: changes(task.wrong),
        partial: changes(task.partial),
        retry: task.retry
          ? {
              first: changes(task.retry.first),
              repair: changes(task.retry.repair),
              failureName: task.retry.failureName,
            }
          : null,
      }),
    };
  });
  if (!fixtureRows.length || !taskRows.length) throw new Error("Empty extension corpus.");
  const body = { schema: SCHEMA, suite: SUITE, fixtures: fixtureRows, tasks: taskRows };
  return { ...body, sha256: hash("manifest", body) };
}
