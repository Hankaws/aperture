/**
 * A frozen identity for the offline agent benchmark's inputs, independent of
 * its outcome baseline. Hashes only: never print the task's or grader's text.
 * This is a Node-only evaluation helper, not part of the app or agent loop.
 */
import { createHash } from "node:crypto";
import type { BenchEdit } from "../cases.ts";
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

function relativePath(path: string): string {
  if (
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
function fileEntries(files: Files): Array<[string, string]> {
  const paths = Object.keys(files).sort().map(relativePath);
  const present = new Set(paths);
  for (const path of paths) {
    const parts = path.split("/");
    if (parts.some((_, i) => i > 0 && present.has(parts.slice(0, i).join("/"))))
      throw new Error("The evaluation corpus contains a file/directory collision.");
  }
  return paths.map((path) => [path, files[path]!]);
}

/** Edits and removals are retained in their declared order. */
const changes = (edits: readonly BenchEdit[]) =>
  edits.map(({ path, search, replace }): [string, string, string] => [
    relativePath(path),
    search,
    replace,
  ]);

const removals = (paths: readonly string[] | undefined) =>
  paths === undefined ? null : paths.map(relativePath);

/**
 * Each fixture is hashed once; a task binds that fixture's digest along with
 * the exact instructions, held-out files, expected removals, and both known
 * answers. Keep task order too: a bounded run may stop before later tasks.
 */
export function corpusManifest(tasks: readonly AgentTask[], fixtures: Fixtures): CorpusManifest {
  if (!tasks.length || !Object.keys(fixtures).length)
    throw new Error("The evaluation corpus must include tasks and fixtures.");
  const fixtureRows = Object.keys(fixtures)
    .sort()
    .map((id) => {
      if (!ID.test(id))
        throw new Error("Evaluation fixture IDs must be nonempty kebab-case names.");
      return { id, sha256: digest("fixture", [id, fileEntries(fixtures[id]!)]) };
    });
  const knownFixtures = new Map(fixtureRows.map(({ id, sha256 }) => [id, sha256]));
  const seen = new Set<string>();
  const taskRows = tasks.map((task) => {
    if (!ID.test(task.id) || seen.has(task.id))
      throw new Error("Evaluation task IDs must be unique, nonempty kebab-case names.");
    seen.add(task.id);
    const fixtureHash = knownFixtures.get(task.fixture);
    if (!fixtureHash) throw new Error("An evaluation task references an unknown fixture.");
    const accept = fileEntries(task.accept);
    const removed = removals(task.removed);
    const solution = {
      edits: changes(task.solution.edits),
      remove: removals(task.solution.remove),
    };
    const wrong = changes(task.wrong);
    const projectPaths = [
      ...Object.keys(fixtures[task.fixture]!),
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
      id: task.id,
      fixture: task.fixture,
      sha256: digest("task", {
        id: task.id,
        fixture: task.fixture,
        fixtureSha256: fixtureHash,
        ask: task.ask,
        accept,
        removed,
        solution,
        wrong,
      }),
    };
  });
  const body = { schema: SCHEMA, fixtures: fixtureRows, tasks: taskRows } as const;
  return { ...body, sha256: digest("manifest", body) };
}
