import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/**
 * Two siblings with the same key are not two keyed children to React. When the
 * key changes it removes only the last of them and leaves the rest on the page,
 * so Settings kept showing the previous project's budget and notes beside the
 * chosen project's. React says so only in a development console.
 */
function keyOf(node) {
  // {cond && <A key={id} />} and {cond ? <A key={id} /> : null} render in this slot.
  if (ts.isJsxExpression(node)) return node.expression ? keyOf(node.expression) : null;
  if (ts.isParenthesizedExpression(node)) return keyOf(node.expression);
  if (ts.isBinaryExpression(node)) return keyOf(node.right);
  if (ts.isConditionalExpression(node)) return keyOf(node.whenTrue) ?? keyOf(node.whenFalse);
  const tag = ts.isJsxElement(node)
    ? node.openingElement
    : ts.isJsxSelfClosingElement(node)
      ? node
      : null;
  const key = tag?.attributes.properties.find(
    (p) => ts.isJsxAttribute(p) && p.name.getText() === "key",
  );
  return key?.initializer?.getText() ?? null;
}

export function sharedKeys(name, code) {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const visit = (node) => {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
      const seen = new Set();
      for (const child of node.children) {
        const key = keyOf(child);
        if (key === null) continue;
        if (seen.has(key)) {
          const { line } = file.getLineAndCharacterOfPosition(child.getStart());
          found.push(`${name}:${line + 1} ${key}`);
        }
        seen.add(key);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

test("the check sees keys shared by siblings, plain and conditional", () => {
  const bad = "const x = <>{id && <A key={id} />}{id && <B key={id} />}</>;";
  assert.deepEqual(sharedKeys("x.tsx", bad), ["x.tsx:1 {id}"]);
  for (const good of [
    "const x = <>{id && <A key={id} />}{id && <B key={`b-${id}`} />}</>;",
    "const x = <><p><A key={id} /></p><p><B key={id} /></p></>;",
    "const x = <Group key={id}><A /><B /></Group>;",
  ])
    assert.deepEqual(sharedKeys("x.tsx", good), []);
});

test("no two siblings in the app share a key", async () => {
  const root = fileURLToPath(new URL("../src/", import.meta.url));
  const files = (await readdir(root, { recursive: true })).filter((f) => f.endsWith(".tsx"));
  assert.ok(files.length > 100, "the app's components were found");
  const found = [];
  for (const file of files)
    found.push(...sharedKeys(`src/${file}`, await readFile(root + file, "utf8")));
  assert.deepEqual(found, []);
});
