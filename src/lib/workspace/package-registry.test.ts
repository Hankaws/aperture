import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  addedDependencies,
  isAddedDependencyFinding,
  judgePackage,
  lookupPackages,
  registryFindings,
  resetRegistryCache,
  skipReason,
  type AddedDep,
  type RegistryFetch,
  type RegistryLookup,
} from "./package-registry.ts";
import { applyLookupsToSafety } from "./package-safety.ts";
import { safetyFindings } from "./safety.ts";

afterEach(() => resetRegistryCache());

const dep = (name: string, spec = "^1.0.0", path = "package.json"): AddedDep => ({
  name,
  spec,
  path,
});

const edit = (path: string, newText: string, deleted = false) => ({
  path,
  newText,
  ...(deleted ? { deleted: true } : {}),
});

test("package.json and a lockfile name the packages the change adds, and a bump is not one", () => {
  const before = JSON.stringify({ dependencies: { react: "^19.0.0" } });
  const after = JSON.stringify({ dependencies: { react: "^19.1.0", lodash: "^4.17.21" } });
  assert.deepEqual(
    addedDependencies({ "package.json": before }, [edit("package.json", after)]).map(
      (row) => row.name,
    ),
    ["lodash"],
  );
  const lockBefore = JSON.stringify({
    packages: { "": { dependencies: { react: "^19.0.0" } } },
  });
  const lockAfter = JSON.stringify({
    packages: { "": { dependencies: { react: "^19.0.0", "left-pad": "1.3.0" } } },
  });
  // The lockfile names a package package.json does not, so it is included.
  assert.deepEqual(
    addedDependencies({ "package-lock.json": lockBefore }, [
      edit("package-lock.json", lockAfter),
    ]).map((row) => [row.name, row.path]),
    [["left-pad", "package-lock.json"]],
  );
  // The same name in package.json is not repeated from the lockfile.
  const both = addedDependencies({ "package.json": before, "package-lock.json": lockBefore }, [
    edit("package.json", after),
    edit(
      "package-lock.json",
      JSON.stringify({
        packages: { "": { dependencies: { react: "^19.1.0", lodash: "^4.17.21" } } },
      }),
    ),
  ]);
  assert.deepEqual(
    both.map((row) => row.name),
    ["lodash"],
  );
});

test("workspace, file, git and private-registry packages are not looked up", () => {
  assert.match(skipReason(dep("app", "workspace:*")) ?? "", /workspace|file or repository/);
  assert.ok(skipReason(dep("tool", "file:../tool")));
  assert.ok(skipReason(dep("tool", "github:someone/tool")));
  assert.ok(skipReason(dep("tool", "someone/tool")));
  assert.ok(skipReason(dep("tool", "git+https://github.com/someone/tool.git")));
  assert.equal(skipReason(dep("lodash", "^4.17.21")), null);
  assert.equal(skipReason(dep("@scope/pkg", "^1.0.0")), null);
  assert.match(
    skipReason(dep("@acme/priv", "1.0.0"), "@acme:registry=https://npm.pkg.github.com") ?? "",
    /private registry/,
  );
  assert.equal(
    skipReason(dep("lodash", "^4.17.21"), "@acme:registry=https://npm.pkg.github.com"),
    null,
  );
  assert.match(
    skipReason(dep("lodash", "^4.17.21"), "registry=https://npm.pkg.github.com") ?? "",
    /private registry/,
  );
  assert.equal(skipReason(dep("lodash", "^4.17.21"), "registry=https://registry.npmjs.org/"), null);
});

test("a missing package is red, a new or little-used one is amber, and a failed lookup is neither", () => {
  const now = new Date("2026-11-29T12:00:00Z");
  assert.equal(judgePackage(dep("no-such-pkg"), { state: "missing" }, null, now).kind, "red");
  assert.match(
    (judgePackage(dep("no-such-pkg"), { state: "missing" }, null, now) as { what: string }).what,
    /does not exist on the npm registry \(likely a made-up name\)/,
  );
  const recent: RegistryLookup = {
    state: "found",
    created: new Date("2026-11-27T00:00:00Z"),
    weeklyDownloads: 10_000,
  };
  const looked = judgePackage(dep("brand-new"), recent, null, now);
  assert.equal(looked.kind, "look");
  assert.match((looked as { what: string }).what, /first published 2 days ago/);
  const quiet: RegistryLookup = {
    state: "found",
    created: new Date("2020-01-01T00:00:00Z"),
    weeklyDownloads: 12,
  };
  const low = judgePackage(dep("quiet-pkg"), quiet, null, now);
  assert.equal(low.kind, "look");
  assert.match((low as { what: string }).what, /very few downloads \(12 in the last week\)/);
  const fine: RegistryLookup = {
    state: "found",
    created: new Date("2015-01-01T00:00:00Z"),
    weeklyDownloads: 5_000_000,
  };
  assert.equal(judgePackage(dep("lodash"), fine, null, now).kind, "ok");
  const failed = judgePackage(dep("maybe"), { state: "error" }, null, now);
  assert.equal(failed.kind, "error");
  assert.match((failed as { what: string }).what, /couldn't check maybe on the npm registry/);
  assert.equal(judgePackage(dep("app", "workspace:*"), null, "workspace", now).kind, "skip");
});

test("registry findings replace the generic new-dependency line, and a failed lookup never passes or goes red", () => {
  const findings = safetyFindings({ "package.json": JSON.stringify({ dependencies: {} }) }, [
    edit(
      "package.json",
      JSON.stringify({ dependencies: { lodash: "^4.17.21", "no-such-pkg": "1.0.0" } }),
    ),
  ]);
  assert.ok(findings.some(isAddedDependencyFinding));
  const missing = registryFindings(findings, [
    { dep: dep("lodash"), judgement: { kind: "ok" } },
    {
      dep: dep("no-such-pkg"),
      judgement: {
        kind: "red",
        what: "no-such-pkg does not exist on the npm registry (likely a made-up name)",
      },
    },
  ]);
  assert.equal(missing.findings[0]?.level, "red");
  assert.match(missing.findings[0]?.what ?? "", /no-such-pkg does not exist/);
  assert.deepEqual(missing.confirmed, ["lodash"]);
  assert.ok(!missing.findings.some(isAddedDependencyFinding));

  const failed = applyLookupsToSafety(
    findings,
    { "package.json": JSON.stringify({ dependencies: {} }) },
    [edit("package.json", JSON.stringify({ dependencies: { lodash: "^4.17.21" } }))],
    new Map([["lodash", { state: "error" }]]),
  );
  assert.equal(failed.status, "skip");
  assert.match(failed.detail, /Couldn't check lodash on the npm registry/);

  const confirmed = applyLookupsToSafety(
    findings.filter((f) => !f.what.includes("no-such")),
    { "package.json": JSON.stringify({ dependencies: {} }) },
    [edit("package.json", JSON.stringify({ dependencies: { lodash: "^4.17.21" } }))],
    new Map([
      [
        "lodash",
        {
          state: "found",
          created: new Date("2015-01-01T00:00:00Z"),
          weeklyDownloads: 5_000_000,
        },
      ],
    ]),
    undefined,
    new Date("2026-11-29T12:00:00Z"),
  );
  assert.equal(confirmed.status, "pass");
  assert.match(confirmed.detail, /New packages exist on the npm registry: lodash/);
});

test("lookups use the registry, cache the result, and treat a 404 as missing", async () => {
  const calls: string[] = [];
  const fetchImpl: RegistryFetch = async (url) => {
    calls.push(url);
    if (url.includes("registry.npmjs.org/no-such-pkg"))
      return { ok: false, status: 404, json: async () => ({}) };
    if (url.includes("registry.npmjs.org/lodash"))
      return {
        ok: true,
        status: 200,
        json: async () => ({ time: { created: "2012-04-23T00:00:00.000Z" } }),
      };
    if (url.includes("downloads/point/last-week/lodash"))
      return { ok: true, status: 200, json: async () => ({ downloads: 4_000_000 }) };
    if (url.includes("registry.npmjs.org/flaky")) throw new Error("network");
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const first = await lookupPackages(["lodash", "no-such-pkg", "flaky"], { fetch: fetchImpl });
  assert.equal(first.get("lodash")?.state, "found");
  assert.equal(first.get("no-such-pkg")?.state, "missing");
  assert.equal(first.get("flaky")?.state, "error");
  const before = calls.length;
  const again = await lookupPackages(["lodash", "no-such-pkg"], { fetch: fetchImpl });
  assert.equal(again.get("lodash")?.state, "found");
  assert.equal(calls.length, before, "a cached name is not fetched again");
  // Scoped names are encoded, not used as a path with a slash.
  const scopedCalls: string[] = [];
  await lookupPackages(["@scope/pkg"], {
    fetch: async (url) => {
      scopedCalls.push(url);
      return { ok: false, status: 404, json: async () => ({}) };
    },
  });
  assert.ok(scopedCalls.some((url) => url.includes("registry.npmjs.org/%40scope%2Fpkg")));
  assert.ok(!scopedCalls.some((url) => url.includes("registry.npmjs.org/@scope/pkg")));
});
