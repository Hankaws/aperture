import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  auditReleaseCandidate,
  formatReport,
  riskAreasOf,
  specKind,
  summarizeDiff,
  type AuditInput,
} from "./release-candidate.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const script = fileURLToPath(
  new URL("../../../scripts/release-candidate-check.ts", import.meta.url),
);

function runCli(args: string[]) {
  return spawnSync(process.execPath, ["--experimental-strip-types", script, ...args], {
    cwd: root,
    encoding: "utf8",
  });
}

const INTEGRITY =
  "sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";

function cleanInput(): AuditInput {
  return {
    base: { ref: "v1.0.0", sha: "a".repeat(40) },
    head: { ref: "HEAD", sha: "b".repeat(40) },
    commits: [{ sha: "b".repeat(40), subject: "Add a thing" }],
    files: [
      { status: "A", path: "src/lib/thing.ts" },
      { status: "M", path: "README.md" },
    ],
    packageJson: {
      name: "aperture",
      version: "1.0.0",
      license: "MIT",
      engines: { node: ">=22" },
      packageManager: "npm@10.0.0",
      dependencies: { left: "^1.0.0" },
      devDependencies: { right: "~2.0.0" },
    },
    lockfile: {
      lockfileVersion: 3,
      packages: {
        "": {
          name: "aperture",
          version: "1.0.0",
          dependencies: { left: "^1.0.0" },
          devDependencies: { right: "~2.0.0" },
        },
        "node_modules/left": {
          version: "1.2.0",
          resolved: "https://registry.npmjs.org/left/-/left-1.2.0.tgz",
          integrity: INTEGRITY,
          license: "MIT",
        },
        "node_modules/right": {
          version: "2.0.1",
          resolved: "https://registry.npmjs.org/right/-/right-2.0.1.tgz",
          integrity: INTEGRITY,
          license: "ISC",
        },
      },
    },
    changelog:
      "# Changelog\n\n## Unreleased\n\n### Added\n\n- **A thing.** It works.\n\n## 1.0.0 - 2026-01-01\n\n### Added\n\n- First.\n",
    packages: [],
    workflowNodeVersions: ["22"],
    rootHasLicense: true,
  };
}

function codes(input: AuditInput) {
  return auditReleaseCandidate(input).findings.map((f) => f.code);
}

test("a clean candidate passes with no blocking findings", () => {
  const report = auditReleaseCandidate(cleanInput());
  assert.equal(report.passed, true);
  assert.equal(report.blocking, 0);
  assert.equal(report.warnings, 0);
  assert.equal(report.dependencies.declared, 2);
  assert.equal(report.dependencies.registryLocked, 2);
  assert.equal(report.dependencies.withIntegrity, 2);
  assert.equal(report.unreleased.items, 1);
  assert.match(formatReport(report), /Passed: no blocking findings/);
});

test("dependency specs are sorted by where they point", () => {
  assert.equal(specKind("^1.2.3"), "registry");
  assert.equal(specKind("~1.2.3"), "registry");
  assert.equal(specKind("1.2.3"), "registry");
  assert.equal(specKind("github:owner/repo"), "git");
  assert.equal(specKind("git+https://example.com/repo.git"), "git");
  assert.equal(specKind("owner/repo#main"), "git");
  assert.equal(specKind("https://example.com/pkg.tgz"), "url");
  assert.equal(specKind("file:../elsewhere"), "file");
  assert.equal(specKind("workspace:*"), "workspace");
  assert.equal(specKind("*"), "wildcard");
  assert.equal(specKind("latest"), "wildcard");
  assert.equal(specKind("x"), "wildcard");
});

test("git, URL and wildcard dependencies block", () => {
  for (const [spec, code] of [
    ["github:owner/repo", "unpinned_git"],
    ["https://example.com/pkg.tgz", "unpinned_url"],
    ["*", "unpinned_wildcard"],
    ["latest", "unpinned_wildcard"],
  ] as const) {
    const input = cleanInput();
    (input.packageJson as { dependencies: Record<string, string> }).dependencies.left = spec;
    (
      input.lockfile as { packages: Record<string, { dependencies: Record<string, string> }> }
    ).packages[""]!.dependencies.left = spec;
    const report = auditReleaseCandidate(input);
    assert.equal(report.passed, false, spec);
    assert.ok(codes(input).includes(code), `${spec}: ${codes(input).join(", ")}`);
  }
});

test("a file dependency inside the repository is noted, one outside blocks", () => {
  const inside = cleanInput();
  (inside.packageJson as { devDependencies: Record<string, string> }).devDependencies.local =
    "file:packages/local";
  const lock = inside.lockfile as { packages: Record<string, Record<string, unknown>> };
  (lock.packages[""] as { devDependencies: Record<string, string> }).devDependencies.local =
    "file:packages/local";
  lock.packages["node_modules/local"] = { resolved: "packages/local", link: true };
  lock.packages["packages/local"] = { name: "local", version: "1.0.0", license: "MIT" };
  assert.ok(codes(inside).includes("local_file_dependency"));
  assert.equal(auditReleaseCandidate(inside).passed, true);

  const outside = cleanInput();
  (outside.packageJson as { devDependencies: Record<string, string> }).devDependencies.local =
    "file:../outside";
  const lock2 = outside.lockfile as { packages: Record<string, Record<string, unknown>> };
  (lock2.packages[""] as { devDependencies: Record<string, string> }).devDependencies.local =
    "file:../outside";
  assert.ok(codes(outside).includes("file_outside_repo"));
  assert.equal(auditReleaseCandidate(outside).passed, false);
});

test("a registry package without an integrity hash blocks, a bundled one does not", () => {
  const input = cleanInput();
  delete (input.lockfile as { packages: Record<string, Record<string, unknown>> }).packages[
    "node_modules/left"
  ]!.integrity;
  const report = auditReleaseCandidate(input);
  assert.equal(report.passed, false);
  assert.ok(report.findings.some((f) => f.code === "missing_integrity" && f.level === "block"));

  const bundled = cleanInput();
  (bundled.lockfile as { packages: Record<string, Record<string, unknown>> }).packages[
    "node_modules/left/node_modules/inner"
  ] = { version: "1.0.0", inBundle: true, license: "MIT" };
  const ok = auditReleaseCandidate(bundled);
  assert.equal(ok.passed, true);
  assert.ok(ok.findings.some((f) => f.code === "bundled_without_integrity" && f.level === "info"));
});

test("package.json and the lockfile must agree", () => {
  const spec = cleanInput();
  (spec.packageJson as { dependencies: Record<string, string> }).dependencies.left = "^1.5.0";
  assert.ok(codes(spec).includes("spec_mismatch"));
  assert.equal(auditReleaseCandidate(spec).passed, false);

  const missing = cleanInput();
  (missing.packageJson as { dependencies: Record<string, string> }).dependencies.extra = "^1.0.0";
  assert.ok(codes(missing).includes("missing_from_lock"));

  const extra = cleanInput();
  delete (extra.packageJson as { devDependencies: Record<string, string> }).devDependencies.right;
  assert.ok(codes(extra).includes("extra_in_lock"));

  const version = cleanInput();
  (version.packageJson as { version: string }).version = "1.0.1";
  assert.ok(codes(version).includes("root_mismatch"));
  assert.equal(auditReleaseCandidate(version).passed, false);

  const unreadable = cleanInput();
  unreadable.lockfile = null;
  assert.ok(codes(unreadable).includes("lockfile_unreadable"));
});

test("a sub-package whose lockfile entry has another version blocks", () => {
  const input = cleanInput();
  const lock = input.lockfile as { packages: Record<string, Record<string, unknown>> };
  lock.packages["packages/tool"] = {
    name: "tool",
    version: "1.0.0",
    dev: true,
    dependencies: { tsc: "6.0.3" },
  };
  lock.packages["packages/tool/node_modules/tsc"] = {
    version: "6.0.3",
    resolved: "https://registry.npmjs.org/tsc/-/tsc-6.0.3.tgz",
    integrity: INTEGRITY,
    license: "Apache-2.0",
  };
  input.packages = [
    {
      dir: "packages/tool",
      manifest: { name: "tool", version: "1.0.0", private: true, dependencies: { tsc: "6.0.3" } },
      hasLicense: false,
      entries: [],
    },
  ];
  assert.equal(auditReleaseCandidate(input).passed, true);

  input.packages[0]!.manifest = {
    name: "tool",
    version: "1.0.1",
    private: true,
    dependencies: { tsc: "6.0.3" },
  };
  assert.ok(codes(input).includes("subpackage_mismatch"));
  assert.equal(auditReleaseCandidate(input).passed, false);

  input.packages[0]!.manifest = {
    name: "tool",
    version: "1.0.0",
    private: true,
    dependencies: { tsc: "6.0.2" },
  };
  assert.ok(codes(input).includes("subpackage_mismatch"));
});

test("an exact override is checked against the locked versions", () => {
  const input = cleanInput();
  (input.packageJson as Record<string, unknown>).overrides = { left: "1.2.0" };
  assert.ok(codes(input).includes("override_applied"));
  (input.packageJson as Record<string, unknown>).overrides = { left: "1.3.0" };
  const report = auditReleaseCandidate(input);
  assert.ok(report.findings.some((f) => f.code === "override_not_applied" && f.level === "warn"));
  assert.equal(report.passed, true);
});

test("changed files are sorted into high-risk areas", () => {
  assert.deepEqual(riskAreasOf("migrations/0060_new.sql"), ["migrations"]);
  assert.deepEqual(riskAreasOf("src/lib/auth/session.ts"), ["auth and security"]);
  assert.deepEqual(riskAreasOf("src/lib/billing/polar.api.ts"), ["billing"]);
  assert.deepEqual(riskAreasOf(".github/workflows/ci.yml"), ["workflows"]);
  assert.deepEqual(riskAreasOf("packages/agent-check/src/index.ts"), ["public packages"]);
  assert.deepEqual(riskAreasOf("package-lock.json"), ["dependencies"]);
  assert.deepEqual(riskAreasOf("packages/agent-check/package.json"), [
    "public packages",
    "dependencies",
  ]);
  assert.deepEqual(riskAreasOf("src/routes/index.tsx"), []);

  const summary = summarizeDiff(
    [{ sha: "1", subject: "a" }],
    [
      { status: "A", path: "migrations/0060_new.sql" },
      { status: "M", path: ".github/workflows/release.yml" },
      { status: "D", path: "docs/old.md" },
      { status: "R100", path: "src/new.ts" },
    ],
  );
  assert.equal(summary.added, 1);
  assert.equal(summary.modified, 1);
  assert.equal(summary.deleted, 1);
  assert.equal(summary.renamed, 1);
  assert.deepEqual(
    summary.risks.map((r) => r.area),
    ["migrations", "workflows"],
  );

  const input = cleanInput();
  input.files.push(
    { status: "A", path: "migrations/0060_new.sql" },
    { status: "M", path: ".github/workflows/ci.yml" },
  );
  const report = auditReleaseCandidate(input);
  assert.ok(report.findings.some((f) => f.code === "risk_migrations" && f.level === "info"));
  assert.ok(report.findings.some((f) => f.code === "risk_workflows"));
  assert.equal(report.passed, true, "risk areas are flagged, not blocking");
  assert.match(report.draftNotes, /- migrations: 1 file/);
});

test("reproducibility: missing engines warns, a publishable package without LICENSE blocks", () => {
  const input = cleanInput();
  delete (input.packageJson as Record<string, unknown>).engines;
  const report = auditReleaseCandidate(input);
  assert.ok(report.findings.some((f) => f.code === "no_engines" && f.level === "warn"));
  assert.equal(report.passed, true);

  const pkg = cleanInput();
  pkg.packages = [
    {
      dir: "packages/cli",
      manifest: { name: "cli", version: "1.0.0", license: "MIT", files: ["dist"] },
      hasLicense: true,
      entries: ["LICENSE"],
    },
  ];
  assert.ok(codes(pkg).includes("publishable_ok"));
  pkg.packages[0]!.hasLicense = false;
  pkg.packages[0]!.entries = [];
  assert.ok(codes(pkg).includes("publishable_incomplete"));
  assert.equal(auditReleaseCandidate(pkg).passed, false);

  const noFiles = cleanInput();
  noFiles.packages = [
    {
      dir: "packages/cli",
      manifest: { name: "cli", version: "1.0.0", license: "MIT" },
      hasLicense: true,
      entries: [],
    },
  ];
  assert.ok(codes(noFiles).includes("publishable_incomplete"));
});

test("draft release notes carry every Unreleased item and say DRAFT and version TBD", () => {
  const input = cleanInput();
  input.changelog =
    "# Changelog\n\n## Unreleased\n\n### Added\n\n- **One.** First item.\n- **Two.** Second\n  item wrapped.\n\n### Fixed\n\n- **Three.** Fixed item.\n\n## 1.0.0 - 2026-01-01\n\n### Added\n\n- Old item.\n";
  const report = auditReleaseCandidate(input);
  assert.equal(report.unreleased.items, 3);
  assert.match(
    report.draftNotes,
    /^DRAFT — not published\. The version is still TBD by the owner\./,
  );
  assert.match(report.draftNotes, /version TBD/);
  assert.match(report.draftNotes, /- \*\*One\.\*\* First item\./);
  assert.match(report.draftNotes, /- \*\*Two\.\*\* Second item wrapped\./);
  assert.match(report.draftNotes, /## Fixed\n\n- \*\*Three\.\*\* Fixed item\./);
  assert.doesNotMatch(report.draftNotes, /Old item/);
  assert.ok(report.draftNotes.indexOf("## Added") < report.draftNotes.indexOf("## Fixed"));
  assert.equal(report.passed, true);

  const none = cleanInput();
  none.changelog = "# Changelog\n\n## 1.0.0 - 2026-01-01\n";
  assert.ok(codes(none).includes("no_unreleased"));
  assert.equal(auditReleaseCandidate(none).passed, false);
});

// CI checks out a pull request one commit deep and without tags, so the newest release tag may
// not be there. Then the default base cannot be found, and the script is asked for a base instead.
function releaseTagReachable(): boolean {
  const tags = spawnSync("git", ["tag", "--merged", "HEAD", "--list", "v*"], {
    cwd: root,
    encoding: "utf8",
  }).stdout;
  return tags.split("\n").some((t) => /^v\d+\.\d+\.\d+$/.test(t.trim()));
}

const tagged = releaseTagReachable();
const baseArgs = tagged ? [] : ["--base", "HEAD"];

test("the script reviews this repository offline and exits 0", () => {
  if (!tagged) {
    const missing = runCli([]);
    assert.equal(missing.status, 2, missing.stdout + missing.stderr);
    assert.match(missing.stderr, /No release tag named vX\.Y\.Z is reachable from HEAD/);
  }
  const run = runCli(baseArgs);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(
    run.stdout,
    tagged ? /^Release candidate review: v\d+\.\d+\.\d+ / : /^Release candidate review: /,
  );
  assert.match(run.stdout, /Passed: no blocking findings/);
});

test("the script prints JSON, and draft notes with --draft-notes", () => {
  const json = runCli([...baseArgs, "--json"]);
  assert.equal(json.status, 0, json.stderr);
  const report = JSON.parse(json.stdout) as {
    passed: boolean;
    draftNotes?: string;
    findings: unknown[];
  };
  assert.equal(report.passed, true);
  assert.equal(report.draftNotes, undefined);
  assert.ok(Array.isArray(report.findings));

  const both = runCli([...baseArgs, "--json", "--draft-notes"]);
  assert.equal(both.status, 0, both.stderr);
  assert.match((JSON.parse(both.stdout) as { draftNotes: string }).draftNotes, /^DRAFT/);

  const notes = runCli([...baseArgs, "--draft-notes"]);
  assert.equal(notes.status, 0, notes.stderr);
  assert.match(notes.stdout, /^DRAFT — not published/);
  assert.match(notes.stdout, /version TBD/);
});

test("the script exits 2 for bad arguments and unknown refs, and changes nothing", () => {
  const before = spawnSync("git", ["status", "--porcelain"], {
    cwd: root,
    encoding: "utf8",
  }).stdout;
  const tagsBefore = spawnSync("git", ["tag", "--list"], { cwd: root, encoding: "utf8" }).stdout;
  for (const args of [
    ["--bogus"],
    ["--base"],
    ["--base", "no-such-ref-xyz"],
    ["--base", "--output=x"],
    ["--head", "a..b"],
  ]) {
    const run = runCli(args);
    assert.equal(run.status, 2, `${args.join(" ")}: ${run.stdout}${run.stderr}`);
  }
  const after = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout;
  const tagsAfter = spawnSync("git", ["tag", "--list"], { cwd: root, encoding: "utf8" }).stdout;
  assert.equal(after, before);
  assert.equal(tagsAfter, tagsBefore);
  const source = readFileSync(script, "utf8");
  assert.doesNotMatch(source, /writeFile|git\(\["(push|commit|checkout|reset)/);
});
