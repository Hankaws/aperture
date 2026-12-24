import assert from "node:assert/strict";
import { test } from "node:test";
import { quickly } from "../test-helpers.ts";
import {
  asksForDisclosure,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_LINES,
  duplicateHits,
  filesOverlap,
  hasDisclosure,
  isMaintainerOnlyConfig,
  isSourcePath,
  isTestPath,
  linkedIssues,
  linesOfHunks,
  maintainerRow,
  parseMaintainerConfig,
  sameFiles,
  titlesAlike,
  type ChangedFile,
  type MaintainerConfig,
  type MaintainerPull,
} from "./maintainer-checks.ts";

const allOn = (more: Partial<MaintainerConfig> = {}): MaintainerConfig => ({
  enabled: true,
  duplicate: true,
  disclosure: true,
  noTests: true,
  oversized: true,
  maxFiles: DEFAULT_MAX_FILES,
  maxLines: DEFAULT_MAX_LINES,
  ...more,
});

const pull = (more: Partial<MaintainerPull> = {}): MaintainerPull => ({
  number: 10,
  title: "Fix the cart total",
  body: "The total was off by one.",
  author: "someone",
  ...more,
});

const files = (...paths: string[]): ChangedFile[] =>
  paths.map((path) => ({ path, added: 4, removed: 1 }));

test("maintainer mode is off unless the Action input or the config file turns it on", () => {
  assert.equal(parseMaintainerConfig(undefined).enabled, false);
  assert.equal(parseMaintainerConfig("{").enabled, false);
  assert.equal(parseMaintainerConfig(JSON.stringify({ checks: [] })).enabled, false);
  const fromInput = parseMaintainerConfig(undefined, "maintainer");
  assert.equal(fromInput.enabled, true);
  assert.equal(fromInput.duplicate, true);
  assert.equal(fromInput.maxFiles, DEFAULT_MAX_FILES);
  assert.equal(parseMaintainerConfig(JSON.stringify({ maintainer: true })).enabled, true);
  const tuned = parseMaintainerConfig(
    JSON.stringify({
      maintainer: { disclosure: false, noTests: false, oversized: { files: 12, lines: 200 } },
    }),
  );
  assert.deepEqual(
    { ...tuned, enabled: true },
    allOn({ disclosure: false, noTests: false, maxFiles: 12, maxLines: 200 }),
  );
  assert.equal(
    parseMaintainerConfig(JSON.stringify({ maintainer: { oversized: false } })).oversized,
    false,
  );
  assert.equal(
    parseMaintainerConfig(JSON.stringify({ maintainer: { "no-tests": false } })).noTests,
    false,
  );
  // The Action turns the mode on; the file can still turn one review off.
  assert.equal(
    parseMaintainerConfig(JSON.stringify({ maintainer: { duplicate: false } }), "maintainer")
      .duplicate,
    false,
  );
});

test("a checks.json that only sets maintainer mode is not missing a checks list", () => {
  assert.equal(isMaintainerOnlyConfig({ maintainer: true }), true);
  assert.equal(isMaintainerOnlyConfig({ maintainer: { noTests: false } }), true);
  assert.equal(isMaintainerOnlyConfig({ checks: [], maintainer: true }), false);
  assert.equal(isMaintainerOnlyConfig({ typo: true }), false);
  assert.equal(isMaintainerOnlyConfig([]), false);
});

test("source and test paths are told apart, and lockfiles are not source", () => {
  assert.equal(isSourcePath("src/cart.ts"), true);
  assert.equal(isSourcePath("src/cart.test.ts"), false);
  assert.equal(isTestPath("src/cart.test.ts"), true);
  assert.equal(isTestPath("src/cart.spec.ts"), true);
  assert.equal(isTestPath("tests/cart.ts"), true);
  assert.equal(isTestPath("__tests__/cart.ts"), true);
  assert.equal(isTestPath("src/cart_test.py"), true);
  assert.equal(isSourcePath("README.md"), false);
  assert.equal(isSourcePath("eslint.config.js"), false);
  assert.equal(isSourcePath("package-lock.json"), false);
  assert.equal(isSourcePath(".github/workflows/ci.yml"), false);
});

test("titles, files and linked issues pick out a possible duplicate", () => {
  assert.equal(titlesAlike("Fix the cart total rounding", "Fix cart total rounding"), true);
  assert.equal(titlesAlike("Add a dark theme", "Fix the login form"), false);
  assert.equal(
    sameFiles(["src/cart.ts", "src/price.ts"], ["src/cart.ts", "src/price.ts", "docs/a.md"]),
    true,
  );
  assert.equal(sameFiles(["src/cart.ts"], ["src/cart.ts"]), true);
  assert.equal(
    sameFiles(["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"], ["src/a.ts", "README.md"]),
    false,
  );
  assert.deepEqual(linkedIssues("Fixes acme/shop#12 and see #15"), [12, 15]);
  assert.deepEqual(linkedIssues("https://github.com/acme/shop/issues/9"), [9]);

  const hits = duplicateHits(
    pull({ title: "Fix the cart total rounding", body: "Fixes #12" }),
    ["src/cart.ts", "src/price.ts"],
    [
      { number: 8, title: "Fix cart total rounding", files: ["src/cart.ts", "src/price.ts"] },
      { number: 9, title: "Unrelated docs", files: ["README.md"], body: "Touches nothing." },
      { number: 11, title: "Another approach", files: ["src/other.ts"], body: "Also fixes #12." },
      { number: 10, title: "This pull request", files: ["src/cart.ts"] },
    ],
  );
  assert.deepEqual(
    hits.map((hit) => [hit.number, hit.why]),
    [
      [8, "same files, similar title"],
      [11, "same issue #12"],
    ],
  );
});

test("Ghostty-style policy is recognised, and a known agent without a disclosure is flagged", () => {
  const ghostty = "All AI usage in any form must be disclosed in the pull request.";
  assert.equal(asksForDisclosure(ghostty), true);
  assert.equal(asksForDisclosure("Please write tests for every change."), false);
  assert.equal(hasDisclosure("Generated with [Claude Code](https://claude.ai/code)"), true);
  assert.equal(hasDisclosure("- [x] I disclosed AI usage"), true);
  assert.equal(hasDisclosure("The total was off by one."), false);

  const missing = maintainerRow({
    config: allOn({ duplicate: false, noTests: false, oversized: false }),
    files: files("src/cart.ts"),
    pull: pull({
      author: "copilot-swe-agent[bot]",
      body: "The total was off by one.",
    }),
    policies: { "AI_POLICY.md": ghostty },
  });
  assert.equal(missing?.status, "warn");
  assert.match(
    missing?.detail ?? "",
    /Copilot left no AI disclosure, which AI_POLICY\.md asks for/,
  );

  const disclosed = maintainerRow({
    config: allOn({ duplicate: false, noTests: false, oversized: false }),
    files: files("src/cart.ts"),
    pull: pull({
      author: "copilot-swe-agent[bot]",
      body: "The total was off by one.\n\nGenerated with [Claude Code](https://claude.ai/code)",
    }),
    policies: { "AI_POLICY.md": ghostty },
  });
  assert.equal(disclosed?.status, "pass");
  assert.match(disclosed?.detail ?? "", /AI disclosure is present/);

  const person = maintainerRow({
    config: allOn({ duplicate: false, noTests: false, oversized: false }),
    files: files("src/cart.ts"),
    pull: pull({ author: "jane", body: "The total was off by one." }),
    policies: { "AI_POLICY.md": ghostty },
  });
  assert.equal(person?.status, "pass", person?.detail);

  const unchecked = maintainerRow({
    config: allOn({ duplicate: false, noTests: false, oversized: false }),
    files: files("src/cart.ts"),
    pull: pull({ author: "jane", body: "- [ ] I disclosed AI usage" }),
    policies: {
      ".github/PULL_REQUEST_TEMPLATE.md": "Please disclose AI usage.\n- [ ] I disclosed AI usage",
    },
  });
  assert.equal(unchecked?.status, "warn");
  assert.match(unchecked?.detail ?? "", /AI disclosure is unchecked/);
});

test("code changed with no test touched is amber, and a test file clears it", () => {
  const none = maintainerRow({
    config: allOn({ duplicate: false, disclosure: false, oversized: false }),
    files: files("src/cart.ts", "README.md"),
    policies: {},
  });
  assert.equal(none?.status, "warn");
  assert.match(none?.detail ?? "", /code changed with no test touched/i);
  assert.doesNotMatch(none?.detail ?? "", /README/);

  const withTest = maintainerRow({
    config: allOn({ duplicate: false, disclosure: false, oversized: false }),
    files: files("src/cart.ts", "src/cart.test.ts"),
    policies: {},
  });
  assert.equal(withTest?.status, "pass");
  assert.match(withTest?.detail ?? "", /tests were touched/);

  const docs = maintainerRow({
    config: allOn({ duplicate: false, disclosure: false, oversized: false }),
    files: files("README.md", "docs/guide.md"),
    policies: {},
  });
  assert.equal(docs?.status, "pass");
  assert.match(docs?.detail ?? "", /no source files/);
});

test("an oversized diff is amber, and lockfiles do not count toward the size", () => {
  const many = Array.from({ length: 41 }, (_, i) => `src/f${i}.ts`);
  const over = maintainerRow({
    config: allOn({
      duplicate: false,
      disclosure: false,
      noTests: false,
      maxFiles: 40,
      maxLines: 800,
    }),
    files: files(...many),
    policies: {},
  });
  assert.equal(over?.status, "warn");
  assert.match(over?.detail ?? "", /41 files, over the 40 the project set/);

  const lines = maintainerRow({
    config: allOn({
      duplicate: false,
      disclosure: false,
      noTests: false,
      maxFiles: 40,
      maxLines: 20,
    }),
    files: [{ path: "src/cart.ts", added: 18, removed: 5 }],
    policies: {},
  });
  assert.equal(lines?.status, "warn");
  assert.match(lines?.detail ?? "", /23 lines, over the 20 the project set/);

  const lock = maintainerRow({
    config: allOn({
      duplicate: false,
      disclosure: false,
      noTests: false,
      maxFiles: 1,
      maxLines: 10,
    }),
    files: [
      { path: "src/cart.ts", added: 2, removed: 1 },
      { path: "package-lock.json", added: 4000, removed: 2000 },
    ],
    policies: {},
  });
  assert.equal(lock?.status, "pass", lock?.detail);
});

test("the one row stays amber, never red, and off when the mode is off", () => {
  assert.equal(
    maintainerRow({
      config: parseMaintainerConfig(undefined),
      files: files("src/cart.ts"),
      policies: {},
    }),
    null,
  );

  const row = maintainerRow({
    config: allOn(),
    files: [
      ...files("src/cart.ts", "src/price.ts"),
      { path: "src/extra.ts", added: 900, removed: 0 },
    ],
    pull: pull({
      title: "Fix the cart total rounding",
      author: "copilot-swe-agent[bot]",
      body: "Fixes #12. The total was off.",
    }),
    neighbors: [
      {
        number: 8,
        title: "Fix cart total rounding",
        files: ["src/cart.ts", "src/price.ts"],
        body: "Same fix.",
      },
    ],
    policies: { "CONTRIBUTING.md": "All AI usage must be disclosed." },
  });
  assert.ok(row);
  assert.equal(row.status, "warn");
  assert.notEqual(row.status, "fail");
  assert.match(row.detail, /possible duplicate of #8/i);
  assert.match(row.detail, /Copilot left no AI disclosure/);
  assert.match(row.detail, /no test touched/);
  assert.match(row.detail, /900 lines|over the 800/);
  assert.match(row.evidence ?? "", /Possible duplicates:/);
});

test("a disabled review is left out, and a missing neighbour list is named rather than guessed", () => {
  const skipped = maintainerRow({
    config: allOn({ disclosure: false, noTests: false, oversized: false }),
    files: files("src/cart.ts", "src/cart.test.ts"),
    pull: pull(),
    neighborsUnavailable: true,
    policies: {},
  });
  assert.equal(skipped?.status, "pass");
  assert.match(skipped?.detail ?? "", /could not be listed/);

  const onlySize = maintainerRow({
    config: allOn({ duplicate: false, disclosure: false, noTests: false, maxFiles: 1 }),
    files: files("src/a.ts", "src/b.ts"),
    policies: {},
  });
  assert.equal(onlySize?.status, "warn");
  assert.doesNotMatch(onlySize?.detail ?? "", /duplicate|disclosure|test/i);
});

test("hunk lines are counted the way a unified diff writes them", () => {
  assert.deepEqual(
    linesOfHunks([
      {
        lines: [
          " export const a = 1;",
          "-export const b = 2;",
          "+export const b = 3;",
          "\\ No newline at end of file",
        ],
      },
    ]),
    { added: 1, removed: 1 },
  );
  assert.deepEqual(filesOverlap(["src/a.ts", "yarn.lock"], ["src/a.ts", "src/b.ts"]).shared, [
    "src/a.ts",
  ]);
});

test("a long description is read quickly, and its issues found", () => {
  const long = "-a".repeat(100_000);
  assert.deepEqual(
    quickly(() => linkedIssues(`${long} closes #12, see acme/shop.js#7`)),
    [7, 12],
  );
  assert.deepEqual(
    quickly(() => linkedIssues("a/a-".repeat(50_000))),
    [],
  );
});
