/**
 * A frozen identity for the offline agent benchmark's inputs, independent of
 * its outcome baseline. Hashes only: never print the task's or grader's text.
 * This is a Node-only evaluation helper, not part of the app or agent loop.
 */
import { createHash } from "node:crypto";
import type { AgentTask } from "./tasks.ts";

const SCHEMA = 1;
const LABEL = "aperture-agent-corpus";
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
type Files = Readonly<Record<string, string>>;
type Fixtures = Readonly<Record<string, Files>>;

export type CorpusManifest = {
  schema: typeof SCHEMA;
  fixtures: Array<{ id: string; sha256: string }>;
  tasks: Array<{ id: string; fixture: string; sha256: string }>;
  sha256: string;
};

function digest(kind: "fixture" | "task" | "manifest", value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify([LABEL, SCHEMA, kind, value]), "utf8")
    .digest("hex");
}

/** Validate before JSON can omit undefined fields, coerce IDs or serialize holes as null. */
function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("The evaluation corpus needs plain data objects.");
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    throw new Error("The evaluation corpus needs plain data objects.");
  return value as Record<string, unknown>;
}

function field(object: Record<string, unknown>, key: string): unknown {
  const property = Object.getOwnPropertyDescriptor(object, key);
  if (!property) return undefined;
  if (!("value" in property)) throw new Error("The evaluation corpus needs plain data fields.");
  return property.value;
}

function denseArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("The evaluation corpus needs dense arrays.");
  const items: unknown[] = [];
  for (let i = 0; i < value.length; i++) {
    const property = Object.getOwnPropertyDescriptor(value, String(i));
    if (!property || !("value" in property))
      throw new Error("The evaluation corpus needs dense arrays.");
    items.push(property.value);
  }
  return items;
}

function text(value: unknown): string {
  if (typeof value !== "string") throw new Error("The evaluation corpus needs text strings.");
  return value;
}

function relativePath(path: unknown): string {
  if (
    typeof path !== "string" ||
    !path ||
    path.includes("\\") ||
    path.includes(":") ||
    [...path].some((character) => character.charCodeAt(0) < 32) ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new Error("The evaluation corpus needs canonical relative file paths.");
  return path;
}

function collides(a: string, b: string): boolean {
  return a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
}

/** Map key insertion order is immaterial; every path and text byte matters. */
function fileEntries(value: unknown): Array<[string, string]> {
  const files = record(value);
  const paths = Object.keys(files).sort().map(relativePath);
  const present = new Set(paths);
  for (const path of paths) {
    const parts = path.split("/");
    if (parts.some((_, i) => i > 0 && present.has(parts.slice(0, i).join("/"))))
      throw new Error("The evaluation corpus contains a file/directory collision.");
  }
  return paths.map((path) => [path, text(field(files, path))]);
}

/** Edits and removals are retained in their declared order. */
const changes = (edits: unknown) =>
  denseArray(edits).map((value): [string, string, string] => {
    const edit = record(value);
    return [
      relativePath(field(edit, "path")),
      text(field(edit, "search")),
      text(field(edit, "replace")),
    ];
  });

const removals = (paths: unknown) =>
  paths === undefined ? null : denseArray(paths).map(relativePath);

/**
 * Each fixture is hashed once; a task binds that fixture's digest along with
 * the exact instructions, held-out files, expected removals, and both known
 * answers. Keep task order too: a bounded run may stop before later tasks.
 */
export function corpusManifest(tasks: readonly AgentTask[], fixtures: Fixtures): CorpusManifest {
  const taskValues = denseArray(tasks);
  const fixtureMap = record(fixtures);
  if (!taskValues.length || !Object.keys(fixtureMap).length)
    throw new Error("The evaluation corpus must include tasks and fixtures.");
  const fixtureData = Object.keys(fixtureMap)
    .sort()
    .map((id) => {
      if (!ID.test(id))
        throw new Error("Evaluation fixture IDs must be nonempty kebab-case names.");
      const entries = fileEntries(field(fixtureMap, id));
      return { id, entries, sha256: digest("fixture", [id, entries]) };
    });
  const knownFixtures = new Map(fixtureData.map((fixture) => [fixture.id, fixture]));
  const seen = new Set<string>();
  const taskRows = taskValues.map((value) => {
    const task = record(value);
    const id = field(task, "id");
    if (typeof id !== "string" || !ID.test(id) || seen.has(id))
      throw new Error("Evaluation task IDs must be unique, nonempty kebab-case names.");
    seen.add(id);
    const fixture = field(task, "fixture");
    if (typeof fixture !== "string")
      throw new Error("An evaluation task references an unknown fixture.");
    const known = knownFixtures.get(fixture);
    if (!known) throw new Error("An evaluation task references an unknown fixture.");
    const ask = text(field(task, "ask"));
    const accept = fileEntries(field(task, "accept"));
    const removed = removals(field(task, "removed"));
    const answer = record(field(task, "solution"));
    const solution = {
      edits: changes(field(answer, "edits")),
      remove: removals(field(answer, "remove")),
    };
    const wrong = changes(field(task, "wrong"));
    const projectPaths = [
      ...known.entries.map(([path]) => path),
      ...(removed ?? []),
      ...solution.edits.map(([path]) => path),
      ...(solution.remove ?? []),
      ...wrong.map(([path]) => path),
    ];
    if (
      !accept.length ||
      accept.some(([path]) => projectPaths.some((other) => collides(path, other)))
    )
      throw new Error(
        "Held-out files must be nonempty and not collide with project or answer paths.",
      );

    return {
      id,
      fixture,
      sha256: digest("task", {
        id,
        fixture,
        fixtureSha256: known.sha256,
        ask,
        accept,
        removed,
        solution,
        wrong,
      }),
    };
  });
  const fixtureRows = fixtureData.map(({ id, sha256 }) => ({ id, sha256 }));
  const body = { schema: SCHEMA, fixtures: fixtureRows, tasks: taskRows } as const;
  return { ...body, sha256: digest("manifest", body) };
}
