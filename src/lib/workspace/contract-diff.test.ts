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
});
