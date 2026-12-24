import assert from "node:assert/strict";
import { test } from "node:test";
import { quickly } from "../test-helpers.ts";
import { chunkSource } from "./chunk.ts";

/** Each part but the file's own: its name, its kind and its lines. */
const parts = (path: string, source: string) =>
  chunkSource(path, source)
    .slice(1)
    .map((part) => `${part.name} ${part.kind} ${part.startLine}-${part.endLine}`);

const CART = `export default class Cart {
  private items = [];

  async add(item) {
    this.items.push(item);
  }

  static async from(items) {
    if (items.length) return null;
  }
}

export async function* pages(cart) {
  yield cart;
}
const total = (cart) => {
  return 0;
};
export const id = async cart => cart.id;
`;

test("classes, functions, arrow functions and methods, with their lines", () => {
  assert.deepEqual(parts("src/cart.ts", CART), [
    "Cart class 1-11",
    "add method 3-6",
    "pages function 13-15",
    "total function 16-18",
    "id function 19-19",
  ]);
  const [file, , add] = chunkSource("src/cart.ts", CART);
  assert.deepEqual([file!.name, file!.kind, file!.text], ["cart.ts", "module", CART]);
  assert.equal(add!.text, "\n  async add(item) {\n    this.items.push(item);\n  }");
  assert.deepEqual(parts("a.ts", "const a = 1;\n"), ["L1-L2 block 1-2"]);
});

test("words that only look like a declaration do not hide the one after them", () => {
  assert.deepEqual(parts("a.js", "function function a() {}"), ["a function 1-1"]);
  assert.deepEqual(parts("a.js", "xfunction b () {}"), ["b function 1-1"]);
  assert.deepEqual(parts("a.js", "function async function c() {}"), ["c function 1-1"]);
  assert.deepEqual(parts("a.js", "const a = const b = x => 1"), ["b function 1-1"]);
  assert.deepEqual(parts("a.js", "const a = (1); const b = async (x) => 1"), ["b function 1-1"]);
  assert.deepEqual(parts("a.js", "\n\n  if (x) {\n\n  get b() {}"), ["b method 4-5"]);
});

test("Python's functions and classes end where the indentation does", () => {
  const source = "class A:\n  def b(self):\n    pass\n\ndef c():\n  pass\nx = 1\n";
  assert.deepEqual(parts("a.py", source), ["A class 1-4", "b function 2-4", "c function 5-6"]);
});

test("a long file is split as fast however it is written, and its parts stay in bounds", () => {
  const size = 200_000;
  for (const [before, part, after] of [
    ["x", "\n", "y"],
    ["x\n  async", " ", "y"],
    ["function", " ", "1"],
    ["function a", " ", "1"],
    ["export", " ", "1"],
    ["", "function", ""],
    ["", "const a=(", ""],
    ["const a=(".repeat(9_000), " ", ")"],
    [`${"const a=(".repeat(9_000)})`, " ", ""],
    ["", "\n a(){", ""],
    ["", "\n a(){'", ""],
    ["", "\nclass a{", ""],
    ["", "\nfunction a(){(", ""],
    ["", "\nconst a = b =>", ""],
  ] as const) {
    const source = before + part.repeat((size - before.length) / part.length) + after;
    const found = quickly(() => chunkSource("a.ts", source));
    const text = found.reduce((sum, { text }) => sum + text.length, 0);
    assert.ok(text < size * 32, `${JSON.stringify(part)}: ${text} characters`);
  }
  const nested = Array.from({ length: 550 }, (_, i) => `${" ".repeat(i)}def a${i}():\n`).join("");
  const found = quickly(() => chunkSource("a.py", nested + " ".repeat(600) + "x\n".repeat(20_000)));
  assert.equal(found.length, 551);
  assert.ok(found.reduce((sum, { text }) => sum + text.length, 0) < 200_000 * 12);
});
