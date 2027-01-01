import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  verifyBundleLicenses,
  writeBundleLicenses,
  POLICY_PATH,
} from "../packages/agent-check/bundle-licenses.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "bundle-licenses-test-"));
  const dist = join(root, "dist");
  const files = {
    LICENSE: "Project license\n",
    "THIRD_PARTY_NOTICES.md": "Prior notices\n",
    "src/local.ts": "export {};\n",
    "packages/agent-check/third-party/ref/LICENSE": "Pinned extra license\n",
  };
  const lock = { packages: {} };
  const policy = { schema: 1, packages: {} };
  const compilerNotices = {
    "LICENSE.txt": "Apache license text\n",
    "ThirdPartyNoticeText.txt": "Exact compiler notice\r\n",
  };
  function packageAt(location, name, version, license, notices) {
    files[`${location}/package.json`] = JSON.stringify({ name, version, license });
    files[`${location}/index.js`] = "// pinned module notice\nexport {};\n";
    for (const [path, text] of Object.entries(notices)) files[`${location}/${path}`] = text;
    lock.packages[location] = { version, license, integrity: `sha512-${name}-${version}` };
    policy.packages[`${name}@${version}`] = {
      license,
      files: Object.fromEntries(Object.entries(notices).map(([path, bytes]) => [path, sha(bytes)])),
    };
  }
  const five = "node_modules/typescript";
  const six = "packages/agent-check/ts6/node_modules/typescript";
  packageAt(five, "typescript", "5.9.3", "Apache-2.0", compilerNotices);
  packageAt(six, "typescript", "6.0.3", "Apache-2.0", compilerNotices);
  const one = "node_modules/@scope/library";
  const twice = "node_modules/container/node_modules/@scope/library";
  const different = "node_modules/other/node_modules/@scope/library";
  packageAt(one, "@scope/library", "1.0.0", "MIT", {
    LICENSE: "MIT one\r\n",
    "lib/LICENSE": "Nested notice\n",
  });
  packageAt(twice, "@scope/library", "1.0.0", "MIT", {
    LICENSE: "MIT one\r\n",
    "lib/LICENSE": "Nested notice\n",
  });
  packageAt(different, "@scope/library", "2.0.0", "MIT", { LICENSE: "MIT two\n" });
  packageAt("node_modules/rolldown", "rolldown", "1.6.0", "MIT", {
    LICENSE: "Runtime MIT\n",
    "THIRD-PARTY-LICENSE": "Runtime credits\n",
  });
  Object.assign(policy.packages["@scope/library@1.0.0"], {
    sourceNotices: [
      {
        module: "index.js",
        firstLine: 1,
        lastLine: 1,
        path: "attribution.txt",
        sha256: sha("// pinned module notice\n"),
      },
    ],
    supplements: [
      {
        component: "reference",
        whenModules: ["index.js"],
        source: "packages/agent-check/third-party/ref/LICENSE",
        path: "supplement/LICENSE",
        sha256: sha("Pinned extra license\n"),
        upstream: "https://example.invalid/pinned",
        gitBlob: "test",
        basis: "reference only",
        moduleHashes: { "index.js": sha(files[`${one}/index.js`]) },
      },
    ],
  });
  files["package-lock.json"] = JSON.stringify(lock);
  files[POLICY_PATH] = JSON.stringify(policy);
  function write(path, text) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  for (const [path, text] of Object.entries(files)) write(path, text);
  const output = [
    {
      type: "chunk",
      fileName: "index.cjs",
      moduleIds: [
        join(root, `${five}/index.js`),
        join(root, `${one}/index.js`),
        join(root, "src/local.ts"),
        "\0rolldown/runtime.js",
      ],
      imports: ["node:fs", "chunk.cjs", "source-map-support"],
      dynamicImports: [],
    },
    {
      type: "chunk",
      fileName: "chunk.cjs",
      moduleIds: [join(root, `${twice}/index.js`), join(root, `${different}/index.js`)],
      imports: [],
      dynamicImports: [],
    },
  ];
  // The known optional external is scoped to the TypeScript compiler chunk.
  const tsModule = `${five}/lib/typescript.js`;
  write(tsModule, "// compiler\n");
  output[0].moduleIds[0] = join(root, tsModule);
  const compilers = [
    { directory: join(root, five), uses: ["lib"] },
    { directory: join(root, six), uses: ["lib6", "ts6"] },
  ];
  return {
    root,
    dist,
    policy,
    lock,
    files,
    write,
    output,
    compilers,
    runtimeFile: join(root, "node_modules/rolldown/index.js"),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function withFixture(run) {
  const f = fixture();
  try {
    return run(f);
  } finally {
    f.cleanup();
  }
}

test("actual graph inventory deduplicates same versions, preserves scoped and nested versions, copied compilers, generated runtime and exact notice bytes", () =>
  withFixture((f) => {
    const manifest = writeBundleLicenses(f);
    assert.equal(manifest.packages.length, 5);
    const same = manifest.packages.find(
      (row) => row.name === "@scope/library" && row.version === "1.0.0",
    );
    assert.equal(same.packageLocations.length, 2);
    assert.equal(same.notices.length, 4);
    assert.deepEqual(same.modules, ["index.js"]);
    assert.deepEqual(manifest.optionalExternals, ["source-map-support"]);
    assert.equal(
      readFileSync(join(f.dist, "licenses/@scope/library/1.0.0/LICENSE"), "utf8"),
      "MIT one\r\n",
    );
    assert.equal(
      readFileSync(join(f.dist, "licenses/@scope/library/1.0.0/attribution.txt"), "utf8"),
      "// pinned module notice\n",
    );
    assert.equal(
      readFileSync(join(f.dist, "licenses/@scope/library/2.0.0/LICENSE"), "utf8"),
      "MIT two\n",
    );
    assert.equal(
      readFileSync(join(f.dist, "licenses/typescript/6.0.3/ThirdPartyNoticeText.txt"), "utf8"),
      "Exact compiler notice\r\n",
    );
    const first = readFileSync(join(f.dist, "licenses/manifest.json"));
    assert(!first.toString().includes(f.root));
    const reversed = {
      ...f,
      output: [...f.output]
        .reverse()
        .map((chunk) => ({ ...chunk, moduleIds: [...chunk.moduleIds].reverse() })),
      compilers: [...f.compilers].reverse(),
    };
    writeBundleLicenses(reversed);
    assert(
      first.equals(readFileSync(join(f.dist, "licenses/manifest.json"))),
      "manifest must be independent of graph iteration order",
    );
  }));

test("missing, changed, unreviewed, mismatched or incomplete notice inputs fail closed", () => {
  for (const [change, expected] of [
    [(f) => rmSync(join(f.root, "node_modules/@scope/library/LICENSE")), /missing required input/],
    [
      (f) => rmSync(join(f.root, "node_modules/container/node_modules/@scope/library/LICENSE")),
      /missing required input/,
    ],
    [(f) => f.write("node_modules/@scope/library/LICENSE", "altered bytes"), /unreviewed bytes/],
    [
      (f) =>
        rmSync(
          join(f.root, "packages/agent-check/ts6/node_modules/typescript/ThirdPartyNoticeText.txt"),
        ),
      /missing required input/,
    ],
    [
      (f) => rmSync(join(f.root, "packages/agent-check/third-party/ref/LICENSE")),
      /missing required input/,
    ],
    [
      (f) =>
        f.write("node_modules/@scope/library/index.js", "// altered source notice\nexport {};\n"),
      /unreviewed source notice/,
    ],
    [
      (f) => {
        delete f.policy.packages["@scope/library@2.0.0"];
        f.write(POLICY_PATH, JSON.stringify(f.policy));
      },
      /unreviewed dependency/,
    ],
    [
      (f) => {
        f.lock.packages["node_modules/@scope/library"].version = "1.0.1";
        f.write("package-lock.json", JSON.stringify(f.lock));
      },
      /does not match lockfile/,
    ],
    [
      (f) => {
        f.lock.packages["node_modules/container/node_modules/@scope/library"].integrity =
          "sha512-different";
        f.write("package-lock.json", JSON.stringify(f.lock));
      },
      /different locked archives/,
    ],
    [
      (f) => {
        f.compilers.pop();
      },
      /compiler inventory/,
    ],
    [
      (f) => {
        f.output[0].imports.push("unexpected-package");
      },
      /unreviewed external import/,
    ],
    [
      (f) => {
        f.output[1].imports.push("source-map-support");
      },
      /unreviewed external import/,
    ],
    [
      (f) => {
        f.output[0].moduleIds.push("\0unknown/runtime.js");
      },
      /unreviewed virtual/,
    ],
    [
      (f) => {
        f.output.push({ type: "asset", fileName: "embedded.bin" });
      },
      /unreviewed emitted asset/,
    ],
  ])
    withFixture((f) => {
      change(f);
      assert.throws(() => writeBundleLicenses(f), expected);
    });
});

// Known profiles use the pinned installed package bytes, but a small explicit
// graph fixture. This unit test never executes the bundled product or publishes.
test("artifact verification rejects missing identities, invalid metadata and graph readback drift", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const dist = mkdtempSync(join(tmpdir(), "bundle-artifact-test-"));
  try {
    const policy = JSON.parse(readFileSync(join(root, POLICY_PATH), "utf8"));
    const moduleIds = [
      ...["@lezer/common", "@lezer/highlight", "@lezer/javascript", "@lezer/lr"].map(
        (name) => `node_modules/${name}/dist/index.js`,
      ),
      "node_modules/typescript/lib/typescript.js",
      // Explicit extra non-attributed module to test complete-build readback.
      "node_modules/undici/index.js",
      "node_modules/zod/v4/classic/errors.js",
    ];
    for (const [name, version] of [
      ["undici", "7.30.5"],
      ["zod", "4.6.7"],
    ]) {
      const rule = policy.packages[`${name}@${version}`];
      const paths = [
        ...(rule.sourceNotices ?? []).map((notice) => notice.module),
        ...(rule.supplements ?? []).flatMap((notice) => notice.whenModules),
      ];
      moduleIds.push(...paths.map((path) => `node_modules/${name}/${path}`));
    }
    const manifest = writeBundleLicenses({
      root,
      dist,
      output: [
        {
          type: "chunk",
          fileName: "index.cjs",
          imports: ["source-map-support"],
          dynamicImports: [],
          moduleIds: [...new Set(moduleIds)]
            .map((path) => join(root, path))
            .concat("\0rolldown/runtime.js"),
        },
      ],
      compilers: [
        { directory: join(root, "node_modules/typescript"), uses: ["lib"] },
        {
          directory: join(root, "packages/agent-check/ts6/node_modules/typescript"),
          uses: ["lib6", "ts6"],
        },
      ],
      runtimeFile: join(root, "node_modules/rolldown/package.json"),
    });
    const options = { root, dist, kind: "aperture-bot" };
    const manifestPath = join(dist, "licenses/manifest.json");
    assert.deepEqual(verifyBundleLicenses(options), manifest);
    assert.deepEqual(verifyBundleLicenses({ ...options, expectedManifest: manifest }), manifest);
    const mutations = [
      (m) => m.packages.pop(),
      (m) => m.packages[0].packageLocations.pop(),
      (m) => m.packages[0].packageLocations.push(m.packages[0].packageLocations[0]),
      (m) => (m.packages[0].packageLocations = ["node_modules/missing"]),
      (m) => (m.packages[0].packageLocations = ["../node_modules/@lezer/common"]),
      (m) => (m.packages[0].integrity = "sha512-wrong"),
      (m) => (m.packages[0].modules = []),
      (m) => m.packages[0].modules.push(m.packages[0].modules[0]),
      (m) => (m.packages[0].modules = ["../escape.js"]),
      (m) => (m.packages[0].uses = ["generated-runtime"]),
      (m) => (m.packages[4].modules = ["fake.js"]),
      (m) =>
        (m.packages[5].packageLocations = ["packages/agent-check/ts6/node_modules/typescript"]),
      (m) => (m.packages[0].notices[0].sourcePath = "other/LICENSE"),
      (m) => (m.packages[0].notices[0].source = "pinned-supplement"),
      (m) => {
        const row = m.packages.find((r) => r.name === "undici");
        row.notices.find((n) => n.source === "pinned-supplement").upstream =
          "https://example.invalid/other";
      },
      (m) => {
        const row = m.packages.find((r) => r.name === "undici");
        row.notices.find((n) => n.source === "pinned-supplement").basis = "false clearance";
      },
      (m) => {
        const row = m.packages.find((r) => r.name === "undici");
        row.notices.find((n) => n.source === "pinned-supplement").gitBlob = "bad";
      },
      (m) => {
        const row = m.packages.find((r) => r.name === "undici");
        row.notices.find((n) => n.source === "installed-source-notice").firstLine++;
      },
      (m) => {
        const row = m.packages.find((r) => r.name === "undici");
        row.modules = row.modules.filter((path) => path !== "lib/core/util.js");
      },
      (m) => (m.project[0].source = "third-party"),
    ];
    function save(m) {
      writeFileSync(manifestPath, JSON.stringify(m, null, 2) + "\n");
    }
    for (const mutate of mutations) {
      const altered = structuredClone(manifest);
      mutate(altered);
      save(altered);
      assert.throws(() => verifyBundleLicenses(options), /Bundle licenses:/);
    }
    const dropped = structuredClone(manifest);
    const undici = dropped.packages.find((r) => r.name === "undici");
    undici.modules = undici.modules.filter((path) => path !== "index.js");
    save(dropped);
    // Structurally valid retained notices cannot authenticate compiled JS.
    assert.deepEqual(verifyBundleLicenses(options), dropped);
    assert.throws(
      () => verifyBundleLicenses({ ...options, expectedManifest: manifest }),
      /differs from graph-derived manifest/,
    );
    save(manifest);
    assert.deepEqual(verifyBundleLicenses(options), manifest);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
