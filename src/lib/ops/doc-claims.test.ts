import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  DEFAULT_DOCS,
  checkDocClaims,
  findClosedSalesClaims,
  findLiveSalesClaims,
  formatDocClaims,
  type DocFile,
} from "./doc-claims.ts";
import { paidPlansForSale } from "../billing/plans.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const script = fileURLToPath(new URL("../../../scripts/doc-claims-check.ts", import.meta.url));
const lib = fileURLToPath(new URL("./doc-claims.ts", import.meta.url));

function runCli(args: string[], cwd = root) {
  return spawnSync(process.execPath, ["--experimental-strip-types", script, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 60_000,
  });
}

const files = new Set([
  "README.md",
  "docs/guide.md",
  "docs/backup.md",
  "CONTRIBUTING.md",
  "scripts/health-probe.ts",
  "scripts/check-changelog-line.mjs",
  "packages/agent-check/README.md",
]);

function check(docs: DocFile[], scripts = ["test", "demo", "release:verify"]) {
  return checkDocClaims({ docs, scripts, exists: (p) => files.has(p) });
}

test("valid docs pass: relative links, anchors, npm run with -s, and scripts/ paths", () => {
  const report = check([
    {
      path: "README.md",
      text: [
        "See [the guide](docs/guide.md) and [backup](docs/backup.md#nightly).",
        "Run `npm run demo`, `npm run -s release:verify` and `npm test`.",
        "The probe is `scripts/health-probe.ts`; the baseline is `scripts/retrieval-baseline.json`.",
        "![demo](docs/guide.md) [site](https://example.com/x) [page](/benchmark) [top](#top)",
        "Also `npm run <test-script>` in the checked project.",
        "[ref]: CONTRIBUTING.md",
      ].join("\n"),
    },
    {
      path: "docs/guide.md",
      text: "Back to [the readme](../README.md) and [the package](../packages/agent-check/README.md).",
    },
  ]);
  assert.deepEqual(report.findings, []);
  assert.equal(report.passed, true);
  assert.equal(report.links, 6);
  assert.equal(report.npmScripts, 2);
  assert.equal(report.scriptPaths, 1);
  assert.match(formatDocClaims(report), /^Documentation claims check: 2 files/);
  assert.match(formatDocClaims(report), /Passed/);
});

test("a broken relative link is reported with its file and line", () => {
  const report = check([
    {
      path: "docs/guide.md",
      text: "ok\n\nSee [missing](missing.md) and [out](../../outside.md).\n![pic](../docs/none.png)",
    },
  ]);
  assert.equal(report.passed, false);
  assert.deepEqual(
    report.findings.map((f) => [f.kind, f.file, f.line, f.found]),
    [
      ["broken_link", "docs/guide.md", 3, "missing.md"],
      ["broken_link", "docs/guide.md", 3, "../../outside.md"],
      ["broken_link", "docs/guide.md", 4, "../docs/none.png"],
    ],
  );
});

test("an npm run command that package.json does not have is reported", () => {
  const report = check([
    { path: "README.md", text: "Run `npm run demo`.\nThen `npm run deploy-now`." },
  ]);
  assert.equal(report.passed, false);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0]!.kind, "unknown_script");
  assert.equal(report.findings[0]!.found, "deploy-now");
  assert.equal(report.findings[0]!.line, 2);
});

test("a scripts/ path that is not in the repository is reported, and .json is not a script", () => {
  const report = check([
    {
      path: "README.md",
      text: "Use `scripts/health-probe.ts`, `scripts/gone.mjs` and `scripts/old.js`.\n`scripts/retrieval-baseline.json`",
    },
  ]);
  assert.deepEqual(
    report.findings.map((f) => [f.kind, f.found]),
    [
      ["missing_script_path", "scripts/gone.mjs"],
      ["missing_script_path", "scripts/old.js"],
    ],
  );
  assert.equal(report.scriptPaths, 3);
});

test("a sentence that says paid plans or Polar checkout are live is reported", () => {
  for (const text of [
    "Polar paid checkout is live on main.",
    "Paid plans are now on sale.",
    "You can buy Pro today.",
    "- Pro and Team plans are available to buy.",
    "Checkout is open.",
  ]) {
    const found = findLiveSalesClaims({ path: "README.md", text });
    assert.equal(found.length, 1, text);
    assert.equal(found[0]!.kind, "live_sales_claim");
  }
});

test("what the documents may say of the sale follows the switch that opens and closes it", () => {
  const passes = (text: string, forSale?: boolean) =>
    checkDocClaims({
      docs: [{ path: "README.md", text }],
      scripts: [],
      exists: () => true,
      forSale,
    }).passed;
  const [open, closed] = [
    "Pro and Team are on sale.",
    "Pro and Team are not on sale at the moment.",
  ];
  assert.deepEqual([passes(open, true), passes(closed, true)], [true, false]);
  assert.deepEqual([passes(open, false), passes(closed, false)], [false, true]);
  assert.deepEqual([passes(open), passes(closed)], [paidPlansForSale, !paidPlansForSale]);
});

test("a sentence that says the paid plans are not sold is reported, one with a condition is not", () => {
  for (const text of [
    "**Paid plans are not on sale.**",
    "Pro and Team are coming soon.",
    "Paid plans aren't sold.",
    "Pro and Team are not yet for sale.",
  ]) {
    const found = findClosedSalesClaims({ path: "README.md", text });
    assert.deepEqual(
      found.map((f) => f.kind),
      ["closed_sales_claim"],
      text,
    );
  }
  for (const text of [
    "With the flag off, Pro and Team show as coming soon.",
    "Paid plans are not sold by a self-hosted copy.",
    "A dark theme for the badge is coming soon.",
    "Pro and Team are on sale on the hosted site.",
  ])
    assert.deepEqual(findClosedSalesClaims({ path: "README.md", text }), [], text);
});

test("saying paid plans are not sold, coming soon, or still in draft is not a claim", () => {
  for (const text of [
    "Paid plans are not sold yet.",
    "Pro and Team are shown as Coming soon, with no prices, run counts, or checkout.",
    "When paid plans are sold, billing will go through Polar.",
    "The Phase 7 Polar stack is still in draft and is not on `main`.",
    "Live commercial sales stay off, and legacy Paddle stays inactive.",
    "Polar checkout will be live only after the owner approves.",
    "The pricing page does not use them, and setting them does not open checkout.",
  ]) {
    assert.deepEqual(findLiveSalesClaims({ path: "README.md", text }), [], text);
  }
});

test("the script checks this repository offline, prints JSON, and exits 0", () => {
  const run = runCli([]);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /^Documentation claims check: \d+ files/);
  assert.match(run.stdout, /Passed: every relative link/);

  const json = runCli(["--json"]);
  assert.equal(json.status, 0, json.stderr);
  const report = JSON.parse(json.stdout) as {
    kind: string;
    checked: string[];
    findings: unknown[];
    passed: boolean;
  };
  assert.equal(report.kind, "aperture-doc-claims");
  assert.equal(report.passed, true);
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.checked, [...DEFAULT_DOCS]);
  for (const doc of DEFAULT_DOCS) assert.ok(existsSync(join(root, doc)), doc);
});

test("the script exits 1 on a doc with findings, 2 on bad arguments, and changes nothing", () => {
  const before = spawnSync("git", ["status", "--porcelain"], {
    cwd: root,
    encoding: "utf8",
  }).stdout;
  // A doc inside the repository, removed again below, with one of each finding.
  const badPath = join(root, "docs", ".doc-claims-test-bad.md");
  try {
    writeFileSync(
      badPath,
      `See [gone](gone.md). Run \`npm run nope\`. \`scripts/nope.ts\`\n\nPro and Team are ${paidPlansForSale ? "not " : ""}on sale.\n`,
    );
    const bad = runCli(["--doc", "docs/.doc-claims-test-bad.md", "--json"]);
    assert.equal(bad.status, 1, bad.stdout + bad.stderr);
    const report = JSON.parse(bad.stdout) as { passed: boolean; findings: { kind: string }[] };
    assert.equal(report.passed, false);
    assert.deepEqual(
      report.findings.map((f) => f.kind),
      [
        "broken_link",
        "unknown_script",
        "missing_script_path",
        paidPlansForSale ? "closed_sales_claim" : "live_sales_claim",
      ],
    );
    const text = runCli(["--doc", "docs/.doc-claims-test-bad.md"]);
    assert.equal(text.status, 1);
    assert.match(text.stdout, /Failed: 4 findings\./);
  } finally {
    rmSync(badPath, { force: true });
  }
  for (const args of [
    ["--bogus"],
    ["--doc"],
    ["--doc", "--json"],
    ["--doc", "no-such-doc.md"],
    ["--doc", "../outside.md"],
  ])
    assert.equal(runCli(args).status, 2, args.join(" "));
  const help = runCli(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage:/);
  const after = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout;
  assert.equal(after, before);
});

test("the check needs no git history or tags, as in a shallow checkout", () => {
  for (const path of [script, lib]) assert.doesNotMatch(readFileSync(path, "utf8"), /git/, path);
});
test("the checker never calls process.exit and has no mutating or network call", () => {
  for (const path of [script, lib]) {
    const source = readFileSync(path, "utf8");
    assert.doesNotMatch(source, /process\.exit\(/, path);
    assert.doesNotMatch(
      source,
      /writeFile|appendFile|rmSync|unlink|mkdir|execFile|execSync|spawn|fetch\(|https?:\/\/|npm publish|git (push|merge|tag)/i,
      path,
    );
  }
  assert.match(readFileSync(script, "utf8"), /process\.exitCode = main\(\)/);
});
