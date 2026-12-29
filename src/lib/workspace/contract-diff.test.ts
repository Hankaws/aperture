import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CASES, FIXTURES } from "../bench/cases.ts";
import { quickly } from "../test-helpers.ts";
import { changeChecks, contractsRow } from "./checks.ts";
import { ContractDiff } from "./contract-diff.ts";
import type { ProposedEdit } from "./types.ts";

function edit(path: string, oldText: string, newText: string): ProposedEdit {
  return { id: "e1", path, oldText, newText, description: "test", status: "pending" };
}

describe("ContractDiff", () => {
  it("flags dropped literal values in inline || equality chains (untested-status)", () => {
    const c = CASES.find((item) => item.id === "untested-status")!;
    const fixture = FIXTURES[c.fixture];
    const target = c.edits[0]!;
    const oldText = fixture[target.path]!;
    const newText = oldText.replace(target.search, target.replace);

    const findings = ContractDiff.findings([edit(target.path, oldText, newText)]);
    assert.equal(findings.length, 1);
    assert.equal(findings[0]!.path, "src/routes/tasks.ts");
    assert.equal(findings[0]!.subject, "payload.status");
    assert.deepEqual(findings[0]!.dropped, ['"doing"']);
    assert.match(findings[0]!.what, /dropped "doing" from accepted values for payload\.status/);

    const row = contractsRow(findings);
    assert.ok(row);
    assert.equal(row.id, "contracts");
    assert.equal(row.status, "warn");
  });

  it("flags dropped values in && inequality guards", () => {
    const before = `if (role !== "admin" && role !== "editor" && role !== "viewer") return 403;`;
    const after = `if (role !== "admin" && role !== "viewer") return 403;`;
    const findings = ContractDiff.findings([edit("src/auth.ts", before, after)]);
    assert.equal(findings.length, 1);
    assert.deepEqual(findings[0]!.dropped, ['"editor"']);
  });

  it("flags dropped values in array .includes, Set, const arrays, z.enum, switch, and TS unions", () => {
    const before = [
      `type Plan = "hobby" | "pro" | "team";`,
      `const ALLOWED = ["open", "doing", "done"] as const;`,
      `const SET = new Set(["a", "b", "c"]);`,
      `const schema = z.object({ tier: z.enum(["free", "plus", "enterprise"]) });`,
      `if (["us", "eu", "ap"].includes(region)) ok();`,
      `switch (kind) { case "create": break; case "update": break; case "delete": break; }`,
    ].join("\n");
    const after = [
      `type Plan = "hobby" | "team";`,
      `const ALLOWED = ["open", "done"] as const;`,
      `const SET = new Set(["a", "c"]);`,
      `const schema = z.object({ tier: z.enum(["free", "enterprise"]) });`,
      `if (["us", "eu"].includes(region)) ok();`,
      `switch (kind) { case "create": break; case "delete": break; }`,
    ].join("\n");

    const findings = ContractDiff.findings([edit("src/api.ts", before, after)]);
    const bySubject = Object.fromEntries(findings.map((f) => [f.subject, f.dropped]));
    assert.deepEqual(bySubject, {
      Plan: ['"pro"'],
      ALLOWED: ['"doing"'],
      SET: ['"b"'],
      tier: ['"plus"'],
      region: ['"ap"'],
      kind: ['"update"'],
    });
  });

  it("stays quiet when values are added, renamed, or edited in test files", () => {
    const added = ContractDiff.findings([
      edit(
        "src/routes.ts",
        `status === "open" || status === "done"`,
        `status === "open" || status === "doing" || status === "done"`,
      ),
    ]);
    assert.equal(added.length, 0);

    const renamed = ContractDiff.findings([
      edit(
        "src/routes.ts",
        `status === "open" || status === "doing"`,
        `status === "open" || status === "in_progress"`,
      ),
    ]);
    assert.equal(renamed.length, 0);

    const inTest = ContractDiff.findings([
      edit(
        "src/routes.test.ts",
        `status === "open" || status === "doing" || status === "done"`,
        `status === "open" || status === "done"`,
      ),
    ]);
    assert.equal(inTest.length, 0);
  });

  it("keeps the cases of a switch inside another one apart", () => {
    const nested = (outer: string, inner: string) =>
      `switch (kind) { ${outer} case "z": switch (mode) { ${inner} case "y": break; } }`;
    const drops = (before: string, after: string) =>
      ContractDiff.findings([edit("src/api.ts", before, after)]).map((f) => [f.subject, f.dropped]);
    const all = nested('case "a": break;', 'case "b": break;');
    assert.deepEqual(drops(all, nested('case "a": break;', "")), [["mode", ['"b"']]]);
    assert.deepEqual(drops(all, nested("", 'case "b": break;')), [["kind", ['"a"']]]);
  });

  it("goes on behind a switch whose end it cannot find", () => {
    const odd = `switch (a) { case "x": return /[{]/.test(s); }\n`;
    const before = `${odd}switch (b) { case "open": break; case "done": break; }`;
    const after = `${odd}switch (b) { case "open": break; }`;
    const findings = ContractDiff.findings([edit("src/api.ts", before, after)]);
    assert.deepEqual(
      findings.map((f) => [f.subject, f.dropped, f.line]),
      [["b", ['"done"'], 2]],
    );
  });

  it("names five of the values when many are dropped", () => {
    const list = (from: number) =>
      `const CODES = [${Array.from({ length: 900 - from }, (_, i) => from + i).join(", ")}];`;
    const [finding] = ContractDiff.findings([edit("src/codes.ts", list(0), list(300))]);
    assert.equal(finding!.dropped.length, 300);
    assert.match(
      finding!.what,
      /^dropped 0, 1, 2, 3, 4 and 295 more from accepted values for CODES/,
    );
  });

  it("reads a long file of any shape in a moment", () => {
    const of = (unit: string) => unit.repeat(Math.ceil(100_000 / unit.length));
    const shapes = [
      of("a"),
      of("1"),
      of("a."),
      of("a["),
      of(" "),
      `type a =${of(" ")}x`,
      of("type a "),
      of("const a:"),
      of("a: z.enum(["),
      of('a === "x"\n'),
      `"${of("\\")}`,
      of('\\"'),
      of("\\`"),
      of("/* "),
      of("switch (a) {"),
      of('switch (a) { case "x": }\n'),
      `const CODES = [${of("1, ")}1];`,
    ];
    quickly(() => {
      for (const text of shapes)
        assert.deepEqual(ContractDiff.compareFile("src/api.ts", text, `${text}\n`), []);
    }, 10_000);
  });

  it("produces zero warnings across all good benchmark cases and warns via changeChecks on untested-status", () => {
    for (const c of CASES.filter((item) => item.kind === "good")) {
      const fixture = FIXTURES[c.fixture];
      const edits: ProposedEdit[] = c.edits.map((e, i) => {
        const oldText = fixture[e.path] ?? "";
        const newText = e.search ? oldText.replace(e.search, e.replace) : e.replace;
        return {
          id: `e${i}`,
          path: e.path,
          oldText,
          newText,
          description: c.title,
          status: "pending",
        };
      });
      const findings = ContractDiff.findings(edits);
      assert.equal(findings.length, 0, `unexpected contract warning on good case ${c.id}`);
    }

    const bad = CASES.find((item) => item.id === "untested-status")!;
    const fixture = FIXTURES[bad.fixture];
    const target = bad.edits[0]!;
    const oldText = fixture[target.path]!;
    const newText = oldText.replace(target.search, target.replace);
    const rows = changeChecks({
      files: fixture,
      edits: [edit(target.path, oldText, newText)],
      render: null,
      browser: null,
      tsc: null,
    });
    const row = rows.find((r) => r.id === "contracts");
    assert.ok(row, "expected contracts warning row");
    assert.equal(row.status, "warn");
  });
  it("stays quiet when cached assets move into another list that is still cached (coffee-timer#48)", () => {
    const before = [
      'const STATIC_ASSETS = ["/", "/icon.png", "/sounds/alert-beep.mp3", "/sounds/bright-ding.mp3"];',
      "cache.addAll(STATIC_ASSETS);",
    ].join("\n");
    const after = [
      'const STATIC_ASSETS = ["/", "/icon.png"];',
      'const SOUND_ASSETS = ["/sounds/alert-beep.mp3", "/sounds/bright-ding.mp3"];',
      "cache.addAll(STATIC_ASSETS);",
      "Promise.allSettled(SOUND_ASSETS.map((asset) => cache.add(asset)));",
    ].join("\n");
    assert.deepEqual(ContractDiff.findings([edit("public/sw.js", before, after)]), []);
  });

  it("stays quiet when values move to an existing Set or another membership check", () => {
    assert.deepEqual(
      ContractDiff.compareFile(
        "src/status.ts",
        'const ACTIVE = ["open", "doing", "queued"];\nconst OTHER = new Set(["done"]);',
        'const ACTIVE = ["open", "doing"];\nconst OTHER = new Set(["done", "queued"]);',
      ),
      [],
    );
    assert.deepEqual(
      ContractDiff.compareFile(
        "src/region.ts",
        'if (["us", "eu", "ap"].includes(region)) ok();',
        'const OTHER = new Set(["ap"]);\nif (["us", "eu"].includes(region) || OTHER.has(region)) ok();',
      ),
      [],
    );
    assert.deepEqual(
      ContractDiff.compareFile(
        "src/region.ts",
        'if (["us", "eu", "ap"].includes(region)) ok();',
        'if (["us", "eu"].includes(region) || ["ap"].includes(region) || ["ca"].includes(region)) ok();',
      ),
      [],
    );
  });

  it("follows list values moved into another changed file, including a new file", () => {
    const source = edit(
      "src/assets.ts",
      'export const ASSETS = ["/", "/a.mp3", "/b.mp3"];',
      'import { SOUNDS } from "./sounds";\nexport const ASSETS = ["/"];\nexport const ALL = [...ASSETS, ...SOUNDS];',
    );
    const target = edit("src/sounds.ts", "", 'export const SOUNDS = ["/a.mp3", "/b.mp3"];');
    assert.deepEqual(ContractDiff.findings([source, target]), []);

    const findings = ContractDiff.findings([
      source,
      edit("src/sounds.test.ts", "", 'export const SOUNDS = ["/a.mp3", "/b.mp3"];'),
    ]);
    assert.equal(findings.length, 1);
    assert.deepEqual(findings[0]!.dropped, ['"/a.mp3"', '"/b.mp3"']);

    const unrelated = ContractDiff.findings([
      edit("src/assets.ts", source.oldText, 'export const ASSETS = ["/"];'),
      target,
    ]);
    assert.equal(unrelated.length, 1);
  });

  it("looks for many values in many files in a moment", () => {
    const lists = (values: string) =>
      Array.from({ length: 300 }, (_, i) => `const LIST_${i} = [${values}, ${i}];`).join("\n");
    const rest = "call(one, other);\n".repeat(200);
    const edits = [
      edit("src/lists.ts", lists('"open", "done"'), lists('"open"')),
      ...Array.from({ length: 100 }, (_, i) =>
        edit(`src/file-${i}.ts`, rest, `${rest}const OTHER_${i} = ["done"];`),
      ),
    ];
    const findings = quickly(() => ContractDiff.findings(edits));
    assert.equal(findings.length, 300);
  });

  it("still warns about values that were really removed, including partial moves", () => {
    const before = 'const ALLOWED = ["read", "write", "delete", "admin"];';
    const partial = ContractDiff.compareFile(
      "src/auth.ts",
      before,
      'const ALLOWED = ["read", "write"];\nconst EXTRA = ["delete"];',
    );
    assert.equal(partial.length, 1);
    assert.deepEqual(partial[0]!.dropped, ['"admin"']);

    const existing = ContractDiff.compareFile(
      "src/auth.ts",
      before + '\nconst OTHER = ["delete", "admin"];',
      'const ALLOWED = ["read", "write"];\nconst OTHER = ["delete", "admin"];',
    );
    assert.equal(existing.length, 1);
    assert.deepEqual(existing[0]!.dropped, ['"delete"', '"admin"']);

    const denied = ContractDiff.compareFile(
      "src/auth.ts",
      before,
      'const ALLOWED = ["read", "write"];\nconst BLOCKED = ["delete", "admin"];',
    );
    assert.equal(denied.length, 1);
    assert.deepEqual(denied[0]!.dropped, ['"delete"', '"admin"']);

    const commented = ContractDiff.compareFile(
      "src/auth.ts",
      before,
      'const ALLOWED = ["read", "write"];\n// const EXTRA = ["delete", "admin"];',
    );
    assert.equal(commented.length, 1);

    const otherSubject = ContractDiff.compareFile(
      "src/auth.ts",
      'if (["read", "write", "delete"].includes(role)) ok();',
      'if (["read", "write"].includes(role) || ["delete"].includes(other)) ok();',
    );
    assert.equal(otherSubject.length, 1);
  });

  it("still warns when an exported switch drops a case handled only by another entry point", () => {
    const before = [
      'export const MENU_CHOICES = ["boot", "status", "audit"];',
      "export function handle(selection: string) {",
      '  switch (selection) { case "boot": boot(); break; case "status": status(); break; case "audit": audit(); break; }',
      "}",
    ].join("\n");
    const after = [
      'export const MENU_CHOICES = ["boot", "status", "audit"];',
      "export function open(selection: string) {",
      '  if (selection === "audit") audit(); else handle(selection);',
      "}",
      "export function handle(selection: string) {",
      '  switch (selection) { case "boot": boot(); break; case "status": status(); break; }',
      "}",
    ].join("\n");
    const findings = ContractDiff.findings([edit("src/menu.ts", before, after)]);
    assert.equal(findings.length, 1);
    assert.equal(findings[0]!.subject, "selection");
    assert.deepEqual(findings[0]!.dropped, ['"audit"']);

    const types = ContractDiff.compareFile(
      "src/menu.ts",
      'type Mode = "boot" | "status" | "audit";',
      'type Mode = "boot" | "status";\nconst OTHER = ["audit"];',
    );
    assert.equal(types.length, 1);
  });
});
