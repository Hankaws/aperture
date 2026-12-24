import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { declarationsIn, passagesIn } from "./chunk.ts";
import { jsParserFor } from "./lezer.ts";

const named = (path: string, source: string) =>
  declarationsIn(path, source).map((it) => `${it.kind} ${it.name} ${it.line}-${it.endLine}`);

test("a component is one declaration to its last line, with the functions inside it", () => {
  // The old reader stopped at the first closed bracket, here the end of the props, and took
  // every call at the start of a line for a method: "return", and "Busy" of setBusy.
  const source = `import { useState } from "react";

const LIMIT = 3;

export function Notes({
  notes,
}: {
  notes: string[];
}) {
  const [busy, setBusy] = useState(false);
  const save = useCallback(async () => {
    setBusy(true);
  }, []);
  function clear(all: boolean) {
    setBusy(all);
  }
  return (
    <p>
      type your message, or let us know
      class names are fine
    </p>
  );
}
`;
  assert.deepEqual(named("src/notes.tsx", source), [
    "constant LIMIT 3-3",
    "function Notes 5-23",
    "function save 11-13",
    "function clear 14-16",
  ]);
});

test("classes, types and methods, also with their arguments on lines of their own", () => {
  const source = `export type Row = { id: string };
export interface Store<T> {
  load(): T;
}
export type Mode = "on" | "off";
export abstract class Cache extends Base {
  #seen = new Map();
  constructor(
    private size: number,
  ) {
    super();
  }
  get size() { return this.n; }
  static async load(
    path: string,
    depth = 1,
  ): Promise<void> {
    await read(path);
    describe("x", () => {
      go();
    });
  }
  private *walk<T>(from: T): Iterable<T> {
    if (from) {
      yield from;
    }
  }
}
export default async function () {}
export const pick = async <T,>(
  rows: T[],
) => rows[0];
const { a, b } = pick;
`;
  assert.deepEqual(named("a.ts", source), [
    "type Row 1-1",
    "type Store 2-4",
    "type Mode 5-5",
    "class Cache 6-28",
    "method constructor 8-12",
    "method size 13-13",
    "method load 14-22",
    "method walk 23-27",
    "function default 29-29",
    "function pick 30-32",
  ]);
  // Not in the source above: the project check "no enum" reads every line of this file.
  assert.deepEqual(named("a.ts", "export enum Mode { On, Off }\n"), ["type Mode 1-1"]);
});

test("Python, Markdown and languages that name a declaration with a word", () => {
  assert.deepEqual(
    named(
      "a.py",
      "LIMIT = 3\n\nclass Store:\n    def load(self):\n        return 1\n\nasync def run(\n    a,\n) -> None:\n    pass\n",
    ),
    ["class Store 3-5", "method load 4-5", "function run 7-10"],
  );
  assert.deepEqual(
    named(
      "a.go",
      "func (s *Server) Handle(w int) {\n\tgo()\n}\n\ntype Row struct {\n\tID int\n}\n",
    ),
    ["function Handle 1-3", "type Row 5-7"],
  );
  assert.deepEqual(
    named(
      "a.rs",
      "pub(crate) async fn load() {\n    x();\n}\nimpl Store {\n    fn get(&self) {}\n}\n",
    ),
    ["function load 1-3", "class Store 4-6", "method get 5-5"],
  );
  // A comment in a code block is not a heading.
  assert.deepEqual(
    named("a.md", "# Setup\n\n```sh\n# install\nnpm ci\n```\n\n## Run it\n\nText\n"),
    ["heading Setup 1-7", "heading Run it 8-11"],
  );
  assert.deepEqual(named("a.css", ".a {\n  color: red;\n}\n"), []);
});

test("a file is cut into passages with nothing left out and nothing twice", () => {
  const source = `import x from "x";

/** Kept for a day. */
export function keep() {
  return 1;
}

const A = 1;
const B = 2;

export function long() {
${"  step();\n".repeat(100)}}
keep.displayName = "keep";
`;
  assert.deepEqual(
    passagesIn("a.ts", source).map((it) => `${it.name || "-"} ${it.startLine}-${it.endLine}`),
    ["- 1-2", "keep 3-7", "A, B 8-10", "long 11-70", "long 71-114"],
  );
});

test("a comment goes with what is below it, but a method that begins with a star does not", () => {
  const body = "    step();\n".repeat(6);
  const source = `class Tree {
  *walk() {
${body}  }
  *all() {}
  // Largest first.
  sorted() {
${body}  }
}
`;
  assert.deepEqual(
    passagesIn("a.ts", source).map((it) => `${it.name} ${it.startLine}-${it.endLine}`),
    ["Tree 1-1", "walk 2-9", "all 10-10", "sorted 11-21"],
  );
});

/** This project's own source, without its tests. */
function ownSource(): Array<[path: string, source: string]> {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.tsx?$/.test(path) && !/\.test\.|routeTree\.gen/.test(path))
    .map((path) => [path, readFileSync(join(root, path), "utf8")]);
}

test("on this project's own source it agrees with the real parser, and covers every line once", () => {
  const kinds: Record<string, string> = {
    FunctionDeclaration: "VariableDefinition",
    ClassDeclaration: "VariableDefinition",
    MethodDeclaration: "PropertyDefinition",
    InterfaceDeclaration: "TypeDefinition",
    TypeAliasDeclaration: "TypeDefinition",
    EnumDeclaration: "TypeDefinition",
  };
  let real = 0;
  let found = 0;
  let sameEnd = 0;
  for (const [path, source] of ownSource()) {
    const lineOf = (offset: number) => source.slice(0, offset).split("\n").length;
    const mine = new Map(declarationsIn(path, source).map((it) => [`${it.name}:${it.line}`, it]));
    jsParserFor(path)
      .parse(source)
      .iterate({
        enter(node) {
          const name = kinds[node.name] && node.node.getChild(kinds[node.name]!);
          if (!name) return;
          real++;
          const it = mine.get(`${source.slice(name.from, name.to)}:${lineOf(name.from)}`);
          if (it) found++;
          if (it?.endLine === lineOf(node.to)) sameEnd++;
        },
      });
    let last = 0;
    for (const { startLine, endLine } of passagesIn(path, source)) {
      assert.equal(startLine, last + 1, `${path} has a gap or an overlap at line ${startLine}`);
      last = endLine;
    }
    assert.equal(last, source.split("\n").length, `${path} is not covered to its end`);
  }
  assert.ok(real > 2_000, `only ${real} declarations to compare`);
  assert.ok(found / real > 0.99, `found ${found} of ${real}`);
  assert.ok(sameEnd / real > 0.98, `${sameEnd} of ${real} end on the same line`);
});

test("no file takes long, whatever is in it", () => {
  // The old reader took 1.3 s for 2,000 blank lines and eight times that for twice as many.
  const awkward = [
    "\n".repeat(200_000),
    " ".repeat(200_000),
    "function a() {\n".repeat(13_000),
    "const a = (\n".repeat(16_000),
    "  foo(\n".repeat(28_000),
    `${"const a = "}${"=(".repeat(100_000)}`,
    "var a=function(b){return b},".repeat(7_000),
    Array.from({ length: 500 }, (_, i) => `${" ".repeat(i)}function a() {`).join("\n"),
    `#${" ".repeat(200_000)}`,
    " *a(){\n".repeat(28_000),
  ];
  const started = performance.now();
  for (const source of awkward)
    for (const path of ["a.ts", "a.py", "a.go", "a.md"]) passagesIn(path, source);
  const ms = performance.now() - started;
  assert.ok(ms < 5_000, `took ${Math.round(ms)} ms`);
});
