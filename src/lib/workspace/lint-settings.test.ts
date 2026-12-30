import assert from "node:assert/strict";
import { test } from "node:test";
import { quickly } from "../test-helpers.ts";
import { lintSettings } from "./lint-settings.ts";
import { safetyFindings } from "./safety.ts";

const FLAT = "eslint.config.js";
/** Settings as projects write them, with these rules, and these blocks after them. */
const flat = (rules: string, more = "", ignores = '"dist/**"') =>
  `import js from "@eslint/js";
import ts from "typescript-eslint";
export default [
  { ignores: [${ignores}] },
  js.configs.recommended,
  ...ts.configs["strict"],
  // { rules: { "no-alert": "error" } },
  { files: ["**/*.ts"], rules: { ${rules} } },
  ${more}
];
`;
const RULES = '"no-console": "error", eqeqeq: ["error", "always"], "ts/no-any": 2';
const WAS = flat(RULES);

type Said = [level: string, what: string, which: string[]];
const judge = (path: string, before: string | undefined, after: string): Said[] =>
  lintSettings(before === undefined ? {} : { [path]: before }, [{ path, newText: after }]).map(
    (f) => [f.level, f.what, f.which],
  );
const OFF = "turns lint rules off in the settings";
const DOWN = "turns lint rules down to a warning";
const OUT = "takes lint rules out of the settings";
const SET = "takes a set of lint rules out of the settings";
const FILES = "leaves files out of linting";
const ALL = "leaves every file out of linting";

test("a rule turned off, down or taken out in ESLint's settings is worth a look", () => {
  const cases: Array<[string, string, string[]]> = [
    [RULES.replace('"no-console": "error"', '"no-console": "off"'), OFF, ["no-console"]],
    [RULES.replace('["error", "always"]', "0"), OFF, ["eqeqeq"]],
    [RULES.replace('["error", "always"]', '["off", "always"]'), OFF, ["eqeqeq"]],
    [RULES.replace('"ts/no-any": 2', "'ts/no-any': `off`"), OFF, ["ts/no-any"]],
    [RULES.replace('"no-console": "error"', '"no-console": "warn"'), DOWN, ["no-console"]],
    [RULES.replace('"ts/no-any": 2', '"ts/no-any": [1]'), DOWN, ["ts/no-any"]],
    [RULES.replace('"no-console": "error", ', ""), OUT, ["no-console"]],
    [RULES.replace('"no-console": "error", ', '/* "no-console": "error", */'), OUT, ["no-console"]],
  ];
  for (const [rules, what, which] of cases)
    assert.deepEqual(judge(FLAT, WAS, flat(rules)), [["look", what, which]], rules);
  // For some files only, in a block of its own, and in a list with another name.
  const block = '{ files: ["src/a.ts"], rules: { "no-console": "off" } },';
  assert.deepEqual(judge(FLAT, WAS, flat(RULES, block)), [["look", OFF, ["no-console"]]]);
  assert.deepEqual(judge(FLAT, WAS, `const testRules = { "no-var": "off" };\n${WAS}`), [
    ["look", OFF, ["no-var"]],
  ]);
  assert.deepEqual(judge(FLAT, WAS, flat(RULES, block.replace("off", "warn"))), [
    ["look", DOWN, ["no-console"]],
  ]);
});

test("rule sets taken out and files left out are worth a look, every file left out is red", () => {
  assert.deepEqual(judge(FLAT, WAS, WAS.replace("  js.configs.recommended,\n", "")), [
    ["look", SET, ["js.configs.recommended"]],
  ]);
  assert.deepEqual(judge(FLAT, WAS, flat(RULES, "", '"dist/**", "src/a.ts"')), [
    ["look", FILES, ["src/a.ts"]],
  ]);
  assert.deepEqual(judge(FLAT, WAS, flat(RULES, 'globalIgnores(["src/b.ts"]),')), [
    ["look", FILES, ["src/b.ts"]],
  ]);
  for (const glob of ["**", "**/*", "*", ".", "./**", "**/*.*"])
    assert.deepEqual(judge(FLAT, WAS, flat(RULES, "", `"${glob}"`)), [["red", ALL, [glob]]], glob);
  // All but the project's own code.
  assert.deepEqual(judge(FLAT, WAS, flat(RULES, "", '"**/*", "!src/**"')), [
    ["look", FILES, ["**/*"]],
  ]);
  const old =
    'module.exports = { "extends": "airbnb", "ignorePatterns": ["dist"], "rules": {} };\n';
  assert.deepEqual(judge(".eslintrc.js", old, old.replace('["dist"]', '["dist", "src/a.js"]')), [
    ["look", FILES, ["src/a.js"]],
  ]);
  assert.deepEqual(judge(".eslintrc.js", old, old.replace('"airbnb"', "[]")), [
    ["look", SET, ["airbnb"]],
  ]);
});

test("settings in JSON are read too: ESLint, Biome, Oxlint and package.json", () => {
  const eslint = '{\n  // Ours.\n  "extends": ["a"], "rules": { "no-var": "error", },\n}\n';
  assert.deepEqual(judge(".eslintrc.json", eslint, eslint.replace('"error"', "0")), [
    ["look", OFF, ["no-var"]],
  ]);
  assert.deepEqual(judge(".eslintrc.json", eslint, eslint.replace('["a"]', "[]")), [
    ["look", SET, ["a"]],
  ]);
  const part = (more: string) => eslint.replace('"rules"', `"overrides": [${more}], "rules"`);
  assert.deepEqual(
    judge(".eslintrc", part(""), part('{ "files": ["a.js"], "rules": { "no-var": "off" } }')),
    [["look", OFF, ["no-var"]]],
  );
  assert.deepEqual(
    judge(
      "package.json",
      '{"eslintConfig":{"rules":{"no-var":2}}}',
      '{"eslintConfig":{"rules":{"no-var":1}}}',
    ),
    [["look", DOWN, ["no-var"]]],
  );
  assert.deepEqual(
    judge(".oxlintrc.json", '{"rules":{"no-var":"deny"}}', '{"rules":{"no-var":"allow"}}'),
    [["look", OFF, ["no-var"]]],
  );
  assert.deepEqual(
    judge("web/.eslintignore", "# Built.\ndist\n", "# Built.\ndist\n# Not ours.\nsrc/old/\n"),
    [["look", FILES, ["src/old/"]]],
  );

  const biome = (linter: object, more: object = {}) => JSON.stringify({ linter, ...more });
  const noVar = (level: unknown) => ({ rules: { recommended: true, style: { noVar: level } } });
  const was = biome(noVar("error"));
  assert.deepEqual(judge("biome.json", was, biome(noVar("off"))), [["look", OFF, ["noVar"]]]);
  assert.deepEqual(judge("biome.json", was, biome(noVar({ level: "off" }))), [
    ["look", OFF, ["noVar"]],
  ]);
  // Options are not rules.
  const options = { rules: { style: { noVar: { level: "error", options: { allow: "off" } } } } };
  assert.deepEqual(judge("biome.json", biome({}), biome(options)), []);
  assert.deepEqual(judge("biome.jsonc", was, was.replace("true", "false")), [
    ["look", OFF, ["recommended"]],
  ]);
  assert.deepEqual(judge("biome.json", was, biome({ ...noVar("error"), enabled: false })), [
    ["red", "switches the linter off", ["linter.enabled"]],
  ]);
  assert.deepEqual(
    judge("biome.json", was, biome(noVar("error"), { files: { includes: ["**", "!!src/a.ts"] } })),
    [["look", FILES, ["src/a.ts"]]],
  );
  const some = { overrides: [{ includes: ["src/b.ts"], linter: { enabled: false } }] };
  assert.deepEqual(judge("biome.json", was, biome(noVar("error"), some)), [
    ["look", FILES, ["src/b.ts"]],
  ]);
});

test("ordinary edits to the linter's settings are left alone", () => {
  const listed = flat(RULES, "", '...shared, "src/old/**"');
  assert.deepEqual(judge(FLAT, listed, listed.replace("[...shared", "[...shared, ...more")), []);
  const words = flat(RULES, 'say("js.configs.b"),');
  assert.deepEqual(judge(FLAT, words, WAS), []);
  const disabled = '{"linter":{"enabled":false}}';
  assert.deepEqual(judge("biome.json", disabled, `${disabled}\n`), []);
  const same: Array<[string, string]> = [
    ["a rule more", flat(`${RULES}, "no-var": "error"`)],
    ["a rule more, as a warning", flat(`${RULES}, "no-var": "warn"`)],
    ["a rule up", flat(RULES.replace("2", '["error", { max: 0 }]'))],
    ["its options", flat(RULES.replace('"always"', '"smart", { "null": "ignore", warn: 0 }'))],
    [
      "a level worked out",
      flat(RULES.replace('"no-console": "error"', '"no-console": isCI ? "error" : "warn"')),
    ],
    ["another set", WAS.replace("js.configs.recommended", "js.configs.all")],
    ["the usual folders", flat(RULES, "", '"dist/**", "coverage/**", "**/node_modules/**"')],
    ["a file back in", flat(RULES, "", "")],
    [
      "words in a string",
      flat(RULES, `{ name: "rules: { eqeqeq: 0 }, ignores: ['a'], js.configs.b" },`),
    ],
    [
      "a new rule with an exception",
      flat(
        RULES,
        '{ files: ["src/**"], ignores: ["src/lib/guards.ts"], rules: { "no-syntax": "error" } },',
      ),
    ],
  ];
  for (const [why, after] of same) assert.deepEqual(judge(FLAT, WAS, after), [], why);
  // An exception from a rule that was there, or beside one, is another thing.
  const block = (rules: string) =>
    `{ ignores: ["src/a.ts"], linterOptions: {}, rules: { ${rules} } },`;
  assert.deepEqual(judge(FLAT, flat(RULES, "{ rules: { a: 2 } },"), flat(RULES, block("a: 2"))), [
    ["look", FILES, ["src/a.ts"]],
  ]);
  // Not settings of a linter, or none that can be read.
  assert.deepEqual(
    judge("src/rules.js", 'x = { rules: { a: "error" } }', 'x = { rules: { a: "off" } }'),
    [],
  );
  assert.deepEqual(judge("package.json", '{"rules":{"a":2}}', '{"rules":{"a":0}}'), []);
  assert.deepEqual(judge(".eslintrc", "rules:\n  a: 2\n", "rules:\n  a: 0\n"), []);
});

test("settings that are new or move are compared with what the project had", () => {
  const off = flat('"no-console": "off"', "", '"src/a.ts"');
  assert.deepEqual(judge(FLAT, undefined, off), []);
  // A second file below the first one takes its place there.
  const says = (files: Record<string, string>, edits: Parameters<typeof lintSettings>[1]) =>
    lintSettings(files, edits).map((f) => [f.path, f.what, f.which]);
  assert.deepEqual(says({ [FLAT]: WAS }, [{ path: `web/${FLAT}`, newText: off }]), [
    [`web/${FLAT}`, OFF, ["no-console"]],
    [`web/${FLAT}`, FILES, ["src/a.ts"]],
  ]);
  assert.deepEqual(says({ [`web/${FLAT}`]: WAS }, [{ path: `api/${FLAT}`, newText: off }]), []);
  // From the older file to the newer one: what was off stays off, what is lost is said.
  const old = {
    ".eslintrc.json": '{"rules":{"no-console":"off","no-var":"error","eqeqeq":"error"}}',
  };
  const gone = { path: ".eslintrc.json", newText: "", deleted: true };
  const moved = flat('"no-console": "off", eqeqeq: "error"');
  assert.deepEqual(says(old, [gone, { path: FLAT, newText: moved }]), [[FLAT, OUT, ["no-var"]]]);
  const all = '{"extends":["a","b"],"ignorePatterns":["src/a.js"]}';
  const less = 'export default [{ extends: ["a"], ignores: ["src/a.js"] }];';
  assert.deepEqual(says({ ".eslintrc.json": all }, [gone, { path: FLAT, newText: less }]), [
    [FLAT, SET, ["b"]],
  ]);
  const asleep = '{"linter":{"enabled":false}}';
  const biome = { path: "biome.json", newText: "", deleted: true };
  assert.deepEqual(
    says({ "biome.json": asleep }, [biome, { path: "biome.jsonc", newText: asleep }]),
    [],
  );
  // Split over two files, nothing is lost.
  const parts = [`export const a = { rules: { ${RULES.slice(0, 21)} } };`, flat(RULES.slice(23))];
  assert.deepEqual(
    says({ [FLAT]: WAS }, [
      { path: FLAT, newText: parts[1]! },
      { path: `web/${FLAT}`, newText: parts[0]! },
    ]),
    [],
  );
  // The only settings taken away: the linter says so itself.
  assert.deepEqual(says({ [FLAT]: WAS }, [{ path: FLAT, newText: "", deleted: true }]), []);
});

test("Safety names them, and a lint script that cannot fail", () => {
  assert.deepEqual(safetyFindings({ [FLAT]: WAS }, [{ path: FLAT, newText: flat("") }]), [
    { level: "look", path: FLAT, what: `${OUT} (no-console, eqeqeq, ts/no-any)` },
  ]);
  const scripts = (lint: string) => JSON.stringify({ scripts: { lint } });
  const lint = (before: string, after: string) =>
    safetyFindings({ "package.json": scripts(before) }, [
      { path: "package.json", newText: scripts(after) },
    ]).map((f) => [f.level, f.what]);
  for (const end of ["|| true", "|| exit 0", "; true", "||:"])
    assert.deepEqual(
      lint("eslint .", `eslint . ${end}`),
      [["red", "stops the lint script from checking anything"]],
      end,
    );
  assert.deepEqual(lint("eslint .", "eslint . || exit 1"), []);
  assert.deepEqual(lint("eslint . || true", "eslint src || true"), []);
});

test("long settings are read in one pass, however they are written", () => {
  const pieces = [
    "rules: {",
    "rules:{a:0,",
    "ignores: ",
    "ignores:[],",
    "a.configs.b.",
    "extends:",
    "w".repeat(50) + "Rules",
    '{"linter":',
    '{"rules":',
    "[",
    "`",
  ];
  quickly(() => {
    for (const piece of pieces)
      for (const path of [FLAT, "biome.json", ".eslintignore"])
        judge(path, "{}", piece.repeat(Math.ceil(200_000 / piece.length)));
    judge("biome.json", "{}", '{"linter":'.repeat(20_000) + "1" + "}".repeat(20_000));
  });
});
