// Distribution-only notice inventory. Based on every module in the *written*
// RollDown chunks, plus the actual copied compiler package roots and generated
// runtime. Never copy node_modules itself or infer inventory from dependencies.
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";

export const POLICY_PATH = "packages/agent-check/bundle-license-policy.json";
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (values) => [...new Set(values)].sort(order);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const fail = (message) => {
  throw new Error(`Bundle licenses: ${message}`);
};

/** Canonical paths in the portable manifest, independent of workspace or OS. */
function canonical(path) {
  if (
    typeof path !== "string" ||
    !path ||
    path.includes("\\") ||
    path.includes(":") ||
    [...path].some((c) => c.charCodeAt(0) < 32) ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    fail("invalid relative notice path");
  return path;
}
function within(root, path) {
  const rel = relative(root, path).split(sep).join("/");
  if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith("../"))
    fail("file is outside its expected root");
  return canonical(rel);
}
function bytesUnder(root, path) {
  const file = join(root, canonical(path));
  let actual;
  try {
    actual = realpathSync(file);
    if (!statSync(actual).isFile()) fail(`not a file: ${path}`);
  } catch {
    fail(`missing required input: ${path}`);
  }
  within(root, actual);
  const bytes = readFileSync(actual);
  if (!bytes.length) fail(`empty required input: ${path}`);
  return bytes;
}
function verified(root, path, hash) {
  const bytes = bytesUnder(root, path);
  if (typeof hash !== "string" || sha256(bytes) !== hash) fail(`unreviewed bytes: ${path}`);
  return bytes;
}
function installedRoot(root, path) {
  // Last node_modules segment finds a nested package; @scope/package is one
  // package identity, not an @scope directory. Real paths handle npm links.
  const parts = within(root, path).split("/");
  const nm = parts.lastIndexOf("node_modules");
  if (nm < 0) return null;
  const offset = nm + 1;
  const first = parts[offset] ?? "";
  const end = offset + (first.startsWith("@") ? 2 : 1);
  const name = parts.slice(offset, end).join("/");
  if (parts.length < end || !/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name))
    fail("unrecognized installed package path");
  return {
    name,
    location: parts.slice(0, end).join("/"),
    directory: join(root, ...parts.slice(0, end)),
    module: parts.slice(end).join("/"),
  };
}

/** Read original source notice lines as bytes (keep LF, CRLF and indentation). */
function noticeLines(bytes, first, last) {
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last < first)
    fail("invalid source notice line range");
  let start = 0;
  for (let i = 1; i < first; i++) {
    const end = bytes.indexOf(10, start);
    if (end < 0) fail("missing source notice line");
    start = end + 1;
  }
  let end = start;
  for (let i = first; i <= last; i++) {
    end = bytes.indexOf(10, end);
    if (end < 0) fail("missing source notice line");
    end++;
  }
  return bytes.subarray(start, end);
}

/** The build result must contain every written chunk. Compilers describe the
 * actual directories used by copyCompilers, not a second guessed resolution. */
export function writeBundleLicenses({ root, dist, output, compilers, runtimeFile }) {
  root = realpathSync(root);
  const policy = json(join(root, POLICY_PATH));
  const lock = json(join(root, "package-lock.json"));
  if (policy.schema !== 1 || !policy.packages || !lock.packages) fail("invalid policy or lockfile");
  const packages = new Map();
  const instances = new Map();
  const optionalExternals = new Set();
  const chunks = new Set(
    output.filter((chunk) => chunk.type === "chunk").map((chunk) => chunk.fileName),
  );
  if (!chunks.size) fail("bundle output has no chunks");

  function addPackage(info, use, modulePath = "") {
    // Validate the manifest for each physical instance, even when the same
    // version already appeared in another chunk or nesting location.
    let instance = instances.get(info.location);
    if (!instance) {
      const meta = json(join(info.directory, "package.json"));
      const entry = lock.packages[info.location];
      const key = `${meta.name}@${meta.version}`;
      if (
        meta.name !== info.name ||
        !entry ||
        entry.link ||
        entry.version !== meta.version ||
        (entry.name !== undefined && entry.name !== meta.name) ||
        entry.license !== meta.license ||
        typeof entry.integrity !== "string" ||
        !entry.integrity.startsWith("sha512-")
      )
        fail(`package does not match lockfile: ${info.location}`);
      const rule = Object.hasOwn(policy.packages, key) ? policy.packages[key] : null;
      if (
        !rule ||
        !["MIT", "Apache-2.0"].includes(meta.license) ||
        rule.license !== meta.license ||
        !rule.files ||
        !Object.keys(rule.files).length
      )
        fail(`unreviewed dependency: ${key}`);
      const required =
        meta.license === "Apache-2.0" ? ["LICENSE.txt", "ThirdPartyNoticeText.txt"] : ["LICENSE"];
      if (required.some((path) => !Object.hasOwn(rule.files, path)))
        fail(`incomplete license policy: ${key}`);
      if (!/^\d+\.\d+\.\d+(?:[-+][a-z0-9.-]+)?$/i.test(meta.version))
        fail("invalid package version");
      let row = packages.get(key);
      if (!row) {
        row = {
          name: meta.name,
          version: meta.version,
          license: meta.license,
          integrity: entry.integrity,
          packageLocations: new Set(),
          uses: new Set(),
          modules: new Set(),
          notices: new Map(),
        };
        packages.set(key, row);
      } else if (row.integrity !== entry.integrity) fail(`different locked archives for ${key}`);
      row.packageLocations.add(info.location);
      instance = { ...info, rule, row, modules: new Set() };
      instances.set(info.location, instance);
    }
    instance.row.uses.add(use);
    if (modulePath) {
      instance.modules.add(modulePath);
      instance.row.modules.add(modulePath);
    }
  }

  for (const chunk of output) {
    if (
      chunk.type !== "chunk" ||
      !Array.isArray(chunk.moduleIds) ||
      !Array.isArray(chunk.imports) ||
      !Array.isArray(chunk.dynamicImports)
    )
      fail("unreviewed emitted asset or chunk metadata");
    for (const path of [...chunk.imports, ...chunk.dynamicImports]) {
      if (chunks.has(path) || chunks.has(path.replace(/^\.\//, "")) || isBuiltin(path)) continue;
      // TypeScript optionally tries require("source-map-support"); it is not
      // included in either artifact and not needed to run the checker.
      if (
        path === "source-map-support" &&
        chunk.moduleIds.some((id) =>
          id.replaceAll("\\", "/").endsWith("/node_modules/typescript/lib/typescript.js"),
        )
      ) {
        optionalExternals.add(path);
        continue;
      }
      fail(`unreviewed external import: ${path}`);
    }
    for (const id of chunk.moduleIds) {
      if (id === "\0rolldown/runtime.js") {
        const info = installedRoot(root, realpathSync(runtimeFile));
        if (info?.name !== "rolldown") fail("unknown generated runtime origin");
        addPackage(info, "generated-runtime");
        continue;
      }
      if (!isAbsolute(id)) fail("unreviewed virtual bundle module");
      const actual = realpathSync(id);
      within(root, actual);
      if (!statSync(actual).isFile()) fail("bundle module is not a file");
      const info = installedRoot(root, actual);
      if (info) {
        if (!info.module) fail("bundle module is not a package file");
        addPackage(info, "bundle", canonical(info.module));
      } else if (id.replaceAll("\\", "/").includes("/node_modules/"))
        fail("unreviewed linked bundle module");
    }
  }
  for (const compiler of compilers) {
    const info = installedRoot(root, realpathSync(compiler.directory));
    if (
      info?.name !== "typescript" ||
      info.module ||
      !Array.isArray(compiler.uses) ||
      !compiler.uses.length ||
      compiler.uses.some((use) => !["lib", "lib6", "ts6"].includes(use))
    )
      fail("unreviewed copied compiler");
    for (const use of compiler.uses) addPackage(info, use);
  }
  const rows = [...packages.values()];
  if (
    !rows.some(
      (row) => row.name === "typescript" && row.uses.has("bundle") && row.uses.has("lib"),
    ) ||
    !rows.some((row) => row.name === "typescript" && row.uses.has("lib6") && row.uses.has("ts6"))
  )
    fail("compiler inventory does not cover bundled and copied compilers");

  // Collect and verify every notice before writing any. Copies use the original
  // Buffer, never text decoding, license substitution or newline normalization.
  const pending = new Map();
  function addNotice(instance, path, bytes, provenance) {
    const destination = canonical(
      `licenses/${instance.row.name}/${instance.row.version}/${canonical(path)}`,
    );
    const notice = { path: destination, sha256: sha256(bytes), ...provenance };
    const previous = instance.row.notices.get(destination);
    if (previous && JSON.stringify(previous) !== JSON.stringify(notice))
      fail(`conflicting notice: ${destination}`);
    instance.row.notices.set(destination, notice);
    pending.set(destination, bytes);
  }
  for (const instance of instances.values()) {
    const { directory, rule, modules } = instance;
    for (const path of Object.keys(rule.files).sort(order)) {
      addNotice(instance, path, verified(directory, path, rule.files[path]), {
        source: "installed-package",
        sourcePath: path,
      });
    }
    for (const notice of rule.sourceNotices ?? []) {
      if (!modules.has(notice.module)) continue;
      const bytes = noticeLines(
        bytesUnder(directory, notice.module),
        notice.firstLine,
        notice.lastLine,
      );
      if (sha256(bytes) !== notice.sha256) fail(`unreviewed source notice: ${notice.module}`);
      addNotice(instance, notice.path, bytes, {
        source: "installed-source-notice",
        sourcePath: notice.module,
        firstLine: notice.firstLine,
        lastLine: notice.lastLine,
        ...(notice.basis ? { basis: notice.basis } : {}),
      });
    }
    for (const notice of rule.supplements ?? []) {
      if (!notice.whenModules.some((module) => modules.has(module))) continue;
      for (const [path, hash] of Object.entries(notice.moduleHashes ?? {}))
        verified(directory, path, hash);
      if (!notice.source.startsWith("packages/agent-check/third-party/"))
        fail("unreviewed supplemental notice source");
      addNotice(instance, notice.path, verified(root, notice.source, notice.sha256), {
        source: "pinned-supplement",
        sourcePath: notice.source,
        component: notice.component,
        upstream: notice.upstream,
        gitBlob: notice.gitBlob,
        basis: notice.basis,
      });
    }
  }
  const project = ["LICENSE", "THIRD_PARTY_NOTICES.md"].map((path) => {
    const bytes = bytesUnder(root, path);
    pending.set(path, bytes);
    return { path, sha256: sha256(bytes) };
  });
  const manifest = {
    schema: 1,
    project,
    optionalExternals: sorted(optionalExternals),
    packages: rows
      .sort((a, b) => order(a.name, b.name) || order(a.version, b.version))
      .map((row) => ({
        ...row,
        packageLocations: sorted(row.packageLocations),
        uses: sorted(row.uses),
        modules: sorted(row.modules),
        notices: [...row.notices.values()].sort((a, b) => order(a.path, b.path)),
      })),
  };
  pending.set("licenses/manifest.json", Buffer.from(JSON.stringify(manifest, null, 2) + "\n"));
  for (const [path, bytes] of pending) {
    const file = join(dist, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  return manifest;
}

/** Artifact smoke verifier (no dependency traversal from the installed artifact).
 * Current reviewed profiles are explicit so tests cannot merely trust a missing
 * package's omission from a generated manifest. Does not run at CLI startup. */
export function verifyBundleLicenses({ root, dist, kind, expectedManifest }) {
  root = realpathSync(root);
  dist = realpathSync(dist);
  const policy = json(join(root, POLICY_PATH));
  const manifest = json(join(dist, "licenses/manifest.json"));
  const lock = json(join(root, "package-lock.json"));
  // A build still has its actual graph-derived object. Verify exact readback,
  // including non-attributed modules; an installed archive does not independently
  // reconstruct the graph from compiled JavaScript.
  if (expectedManifest !== undefined && !isDeepStrictEqual(manifest, expectedManifest))
    fail("artifact differs from graph-derived manifest");
  const common = [
    "@lezer/common@1.5.7",
    "@lezer/highlight@1.2.5",
    "@lezer/javascript@1.5.8",
    "@lezer/lr@1.4.10",
    "rolldown@1.6.0",
    "typescript@5.9.3",
    "typescript@6.0.3",
  ];
  const expected =
    kind === "agent-check"
      ? common
      : kind === "aperture-bot"
        ? [...common, "undici@7.30.5", "zod@4.6.7"]
        : fail("unknown artifact profile");
  if (
    manifest.schema !== 1 ||
    !Array.isArray(manifest.packages) ||
    !isDeepStrictEqual(
      manifest.packages.map((row) => `${row.name}@${row.version}`),
      expected.sort(order),
    )
  )
    fail("artifact package inventory mismatch");
  if (JSON.stringify(manifest.optionalExternals) !== JSON.stringify(["source-map-support"]))
    fail("artifact external inventory mismatch");
  const expectedPaths = new Set(["licenses/manifest.json"]);
  if (!Array.isArray(manifest.project) || manifest.project.length !== 2)
    fail("artifact project notice inventory mismatch");
  for (const [index, path] of ["LICENSE", "THIRD_PARTY_NOTICES.md"].entries()) {
    const source = bytesUnder(root, path);
    const entry = manifest.project[index];
    if (
      !isDeepStrictEqual(entry, { path, sha256: sha256(source) }) ||
      !source.equals(bytesUnder(dist, path))
    )
      fail(`project notice mismatch: ${path}`);
  }
  function canonicalList(values, label, requireEntries = true) {
    if (
      !Array.isArray(values) ||
      (requireEntries && !values.length) ||
      values.some((value) => typeof value !== "string" || canonical(value) !== value) ||
      !isDeepStrictEqual(values, sorted(values))
    )
      fail(`invalid artifact ${label}`);
  }
  for (const row of manifest.packages) {
    const rule = policy.packages[`${row.name}@${row.version}`];
    if (!rule || rule.license !== row.license) fail("artifact license policy mismatch");
    canonicalList(row.packageLocations, "package locations");
    canonicalList(row.modules, "module paths", false);
    if (!row.integrity || typeof row.integrity !== "string" || !row.integrity.startsWith("sha512-"))
      fail(`invalid artifact integrity: ${row.name}`);
    for (const location of row.packageLocations) {
      const entry = Object.hasOwn(lock.packages, location) ? lock.packages[location] : null;
      if (
        (location !== `node_modules/${row.name}` &&
          !location.endsWith(`/node_modules/${row.name}`)) ||
        !entry ||
        entry.link ||
        (entry.name !== undefined && entry.name !== row.name) ||
        entry.version !== row.version ||
        entry.license !== row.license ||
        entry.integrity !== row.integrity
      )
        fail(`artifact package location does not match lockfile: ${row.name}`);
    }
    const expectUses =
      row.name === "typescript"
        ? row.version === "5.9.3"
          ? ["bundle", "lib"]
          : ["lib6", "ts6"]
        : row.name === "rolldown"
          ? ["generated-runtime"]
          : ["bundle"];
    const hasBundledModules = row.modules.length > 0;
    if (
      !isDeepStrictEqual(row.uses, expectUses) ||
      hasBundledModules !== expectUses.includes("bundle")
    )
      fail(`artifact package usage mismatch: ${row.name}`);
    if (
      row.name === "typescript" &&
      !isDeepStrictEqual(
        row.packageLocations,
        row.version === "5.9.3"
          ? ["node_modules/typescript"]
          : ["packages/agent-check/ts6/node_modules/typescript"],
      )
    )
      fail("artifact compiler provenance mismatch");
    const packagePath = `licenses/${row.name}/${row.version}/`;
    const expectedFiles = new Map();
    function expectNotice(path, hash, provenance) {
      const destination = packagePath + path;
      expectedFiles.set(destination, { path: destination, sha256: hash, ...provenance });
    }
    for (const [path, hash] of Object.entries(rule.files))
      expectNotice(path, hash, { source: "installed-package", sourcePath: path });
    for (const notice of rule.sourceNotices ?? []) {
      if (!row.modules.includes(notice.module))
        fail(`expected source module missing: ${notice.module}`);
      expectNotice(notice.path, notice.sha256, {
        source: "installed-source-notice",
        sourcePath: notice.module,
        firstLine: notice.firstLine,
        lastLine: notice.lastLine,
        ...(notice.basis ? { basis: notice.basis } : {}),
      });
    }
    for (const notice of rule.supplements ?? []) {
      if (!notice.whenModules.some((module) => row.modules.includes(module)))
        fail(`expected supplemental source missing: ${notice.component}`);
      expectNotice(notice.path, notice.sha256, {
        source: "pinned-supplement",
        sourcePath: notice.source,
        component: notice.component,
        upstream: notice.upstream,
        gitBlob: notice.gitBlob,
        basis: notice.basis,
      });
    }
    if (!Array.isArray(row.notices) || row.notices.length !== expectedFiles.size)
      fail(`artifact notice count mismatch: ${row.name}`);
    canonicalList(
      row.notices.map((notice) => notice.path),
      "notice paths",
    );
    for (const notice of row.notices) {
      if (
        expectedPaths.has(notice.path) ||
        !isDeepStrictEqual(notice, expectedFiles.get(notice.path))
      )
        fail(`artifact notice inventory mismatch: ${row.name}`);
      verified(dist, notice.path, notice.sha256);
      expectedPaths.add(notice.path);
    }
  }
  function walk(path) {
    for (const item of readdirSync(join(dist, path), { withFileTypes: true })) {
      const child = `${path}/${item.name}`;
      if (item.isDirectory()) walk(child);
      else if (!item.isFile() || !expectedPaths.delete(child))
        fail(`unexpected artifact notice: ${child}`);
    }
  }
  walk("licenses");
  if (expectedPaths.size) fail("artifact has missing notice files");
  return manifest;
}
