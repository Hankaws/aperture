import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { explain, findAliasImports, staticImports } from "./check-test-imports.mjs";

function tree(files) {
  const root = mkdtempSync(join(tmpdir(), "alias-"));
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), body);
  }
  return root;
}

test("an `@/` import is found in a module a test reaches through another module", () => {
  const root = tree({
    "src/lib/a.test.ts": 'import { a } from "./a.ts";\n',
    "src/lib/a.ts": 'import { b } from "./deep/b.ts";\nexport const a = b;\n',
    "src/lib/deep/b.ts":
      'import { planById } from "@/lib/billing/plans";\nexport const b = planById;\n',
  });
  try {
    const found = findAliasImports(root);
    assert.deepEqual(
      found.map((p) => [p.file, p.specifier]),
      [["src/lib/deep/b.ts", "@/lib/billing/plans"]],
    );
    assert.match(explain(found[0]), /relative path with the \.ts extension/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("type-only `@/` imports and modules no test reaches are fine", () => {
  const root = tree({
    "src/lib/a.test.ts": 'import { a } from "./a.ts";\n',
    "src/lib/a.ts": 'import type { X } from "@/lib/x";\nexport const a = 1;\n',
    "src/lib/unreached.ts": 'import { y } from "@/lib/y";\nexport const u = y;\n',
  });
  try {
    assert.deepEqual(findAliasImports(root), []);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("staticImports reads multi-line, side-effect and re-export forms", () => {
  const specs = staticImports(
    'import {\n  a,\n  b,\n} from "@/one";\nimport "@/two";\nexport * from "@/three";\nimport type { T } from "@/four";\n',
  );
  assert.deepEqual(specs, [
    { specifier: "@/one", typeOnly: false },
    { specifier: "@/two", typeOnly: false },
    { specifier: "@/three", typeOnly: false },
    { specifier: "@/four", typeOnly: true },
  ]);
});

test("every module the repo's tests reach resolves under bare node", () => {
  assert.deepEqual(findAliasImports().map(explain), []);
});
