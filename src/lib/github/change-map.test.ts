import assert from "node:assert/strict";
import { test } from "node:test";
import type { CheckRow } from "../workspace/checks.ts";
import { changeMap, changeMapMarkdown } from "./change-map.ts";

const hunk = (...lines: string[]) => ({ newStart: 1, newCount: lines.length, lines });
const row = (over: Partial<CheckRow>): CheckRow => ({
  id: "types",
  label: "Types",
  status: "pass",
  detail: "",
  ...over,
});

test("files by folder, root first, each with what it gained and lost", () => {
  const map = changeMap(
    [
      { path: "src/lib/b.ts", status: "modified", hunks: [hunk(" a", "-b", "+c", "+d")] },
      { path: "README.md", status: "modified", hunks: [hunk("+x")] },
      { path: "src/lib/a.ts", status: "added", hunks: [hunk("+1", "+2")] },
      { path: "docs/old.md", status: "removed", hunks: [hunk("-1")] },
    ],
    [],
  );
  assert.deepEqual(
    map.map((f) => [f.dir, f.files.map((x) => `${x.name} ${x.change} +${x.added} -${x.removed}`)]),
    [
      ["", ["README.md modified +1 -0"]],
      ["docs", ["old.md removed +0 -1"]],
      ["src/lib", ["a.ts added +2 -0", "b.ts modified +2 -1"]],
    ],
  );
  assert.ok(map.every((f) => f.status === "pass"));
});

test("a file a red check names is red, one worth a look amber, and its folder takes the worst", () => {
  const map = changeMap(
    [
      { path: "src/page.ts", status: "modified", hunks: [] },
      { path: "src/data.ts", status: "modified", hunks: [] },
      { path: "src/a.ts", status: "modified", hunks: [] },
      { path: "test/page.test.ts", status: "modified", hunks: [] },
    ],
    [
      row({
        status: "fail",
        detail:
          "src/page.ts: TS2322 at line 2: Type 'string' is not assignable to type 'number'. (+1 more)",
      }),
      row({
        id: "safety",
        label: "Safety",
        status: "warn",
        detail: "Already there before this change: test/page.test.ts: an eslint-disable",
      }),
      // A passing row names files too; that is not a flag.
      row({ id: "parse", label: "Parses", status: "pass", detail: "src/a.ts parses." }),
    ],
  );
  const by = Object.fromEntries(map.flatMap((f) => f.files.map((x) => [x.path, x])));
  assert.equal(by["src/page.ts"].status, "fail");
  assert.deepEqual(by["src/page.ts"].checks, ["Types"]);
  assert.equal(by["test/page.test.ts"].status, "warn");
  assert.equal(by["src/a.ts"].status, "pass");
  // "src/data.ts" is not named by "src/a.ts" or anything else.
  assert.equal(by["src/data.ts"].status, "pass");
  assert.deepEqual(
    map.map((f) => [f.dir, f.status]),
    [
      ["src", "fail"],
      ["test", "warn"],
    ],
  );
});

test("a row's own path counts even when its text does not repeat it", () => {
  const [folder] = changeMap(
    [{ path: "a/b.js", status: "modified", hunks: [] }],
    [
      row({
        id: "imports",
        label: "Imports resolve",
        status: "fail",
        detail: "1 import does not resolve.",
        path: "a/b.js",
      }),
    ],
  );
  assert.equal(folder!.files[0]!.status, "fail");
});

test("counts given instead of hunks are used as they are", () => {
  const [folder] = changeMap([{ path: "a.ts", status: "modified", added: 3, removed: 2 }], []);
  assert.deepEqual([folder!.files[0]!.added, folder!.files[0]!.removed], [3, 2]);
});

test("as Markdown: a folded section, open when something is flagged, one line per folder", () => {
  const map = changeMap(
    [
      { path: "README.md", status: "modified", added: 1, removed: 1 },
      { path: "src/page.ts", status: "added", added: 12 },
      { path: "src/old_name.ts", status: "removed", removed: 4 },
    ],
    [row({ status: "fail", detail: "src/page.ts: TS2322 at line 2." })],
  );
  assert.equal(
    changeMapMarkdown(map),
    [
      "<details open><summary>What changed: 3 files, 1 red</summary>",
      "",
      "- **./** README.md (+1 −1)",
      "- **src/** old\\_name.ts (deleted −4) · 🔴 page.ts (new +12)",
      "",
      "🔴 named by a red check · 🟡 by one worth a look",
      "",
      "</details>",
    ].join("\n"),
  );
  // Nothing flagged: folded shut. Over the limit: how many more.
  const many = changeMap(
    Array.from({ length: 5 }, (_, i) => ({ path: `f${i}.ts`, status: "modified" as const })),
    [],
  );
  const text = changeMapMarkdown(many, 3);
  assert.match(text, /^<details><summary>What changed: 5 files<\/summary>/);
  assert.match(text, /^- and 2 more$/m);
  assert.equal(changeMapMarkdown([]), "");
});

test("given a link, each file in the Markdown opens its change", () => {
  const map = changeMap([{ path: "src/[draft].ts", status: "modified", added: 2, removed: 1 }], []);
  const md = changeMapMarkdown(
    map,
    40,
    (path) => `https://example.test/${encodeURIComponent(path)}`,
  );
  assert.match(
    md,
    /^- \*\*src\/\*\* \[\\\[draft\\\]\.ts\]\(https:\/\/example\.test\/src%2F%5Bdraft%5D\.ts\) \(\+2 −1\)$/m,
  );
  assert.doesNotMatch(changeMapMarkdown(map), /\]\(/, "no link without one");
});
