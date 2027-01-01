import { createHash } from "node:crypto";
import {
  constants,
  copyFileSync,
  lstatSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PortableDemoError } from "./portable-demo-config.mjs";
import { NODE_ENTRY, NODE_PRESET } from "./portable-node-config.mjs";

export const MANIFEST = "portable-manifest.json";
const assets = [
  [/^pglite-.+\.data$/, "pglite.data"],
  [/^pglite-.+\.wasm$/, "pglite.wasm"],
  [/^initdb-.+\.wasm$/, "initdb.wasm"],
];

function invalid() {
  throw new PortableDemoError(
    "The standalone artifact is incomplete or its integrity check failed.",
  );
}

function requireDirectory(path) {
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) invalid();
}

function requireFile(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) invalid();
  return stat;
}

function hashFile(path) {
  const stat = requireFile(path);
  const bytes = readFileSync(path);
  if (bytes.length !== stat.size) invalid();
  return { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}

function copyVerified(source, target) {
  const expected = hashFile(source);
  if (expected.size === 0) invalid();
  copyFileSync(source, target, constants.COPYFILE_EXCL);
  if (JSON.stringify(hashFile(target)) !== JSON.stringify(expected)) invalid();
}

function metadata(root) {
  const path = join(root, "nitro.json");
  if (requireFile(path).size > 1_000_000) invalid();
  const meta = JSON.parse(readFileSync(path, "utf8"));
  if (
    meta.preset !== NODE_PRESET ||
    meta.serverEntry !== NODE_ENTRY ||
    meta.publicDir !== "public"
  ) {
    invalid();
  }
  requireDirectory(join(root, "server"));
  requireDirectory(join(root, "public"));
  if (!requireFile(join(root, NODE_ENTRY)).size) invalid();
  return meta;
}

function inventory(root) {
  const records = [];
  requireDirectory(root);
  function visit(dir, prefix = "") {
    for (const name of readdirSync(dir).sort()) {
      if (name.includes("\\") || name.includes("/") || name === "." || name === "..") invalid();
      const path = join(dir, name);
      const relative = prefix + name;
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) invalid();
      if (stat.isDirectory()) {
        visit(path, relative + "/");
      } else if (stat.isFile()) {
        if (relative !== MANIFEST) records.push({ path: relative, ...hashFile(path) });
      } else {
        invalid();
      }
    }
  }
  visit(root);
  return records.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function assetPairs(root) {
  const publicAssets = join(root, "public", "assets");
  const libs = join(root, "server", "_libs");
  requireDirectory(publicAssets);
  requireDirectory(join(root, "server"));
  requireDirectory(libs);
  const files = readdirSync(publicAssets);
  return assets.map(([pattern, name]) => {
    const hits = files.filter((file) => pattern.test(file));
    if (hits.length !== 1) invalid();
    return [join(publicAssets, hits[0]), join(libs, name)];
  });
}

function expectedManifest(root) {
  const meta = metadata(root);
  if (meta.commands?.preview !== "node ./launch.mjs") invalid();
  for (const [source, target] of assetPairs(root)) {
    const original = hashFile(source);
    if (!original.size || JSON.stringify(original) !== JSON.stringify(hashFile(target))) invalid();
  }
  for (const file of [
    "launch.mjs",
    "runtime.mjs",
    "portable-demo-config.mjs",
    "portable-node-config.mjs",
    "portable-node-artifact.mjs",
    "portable-node-guard.mjs",
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
  ]) {
    if (!requireFile(join(root, file)).size) invalid();
  }
  return { version: 1, preset: NODE_PRESET, serverEntry: NODE_ENTRY, files: inventory(root) };
}

/** Package only the known output from this isolated build, preserving license notices. */
export function packageArtifact(source, root) {
  requireDirectory(root);
  const meta = metadata(root);
  // Reject links/special files before touching anything in the generated output.
  inventory(root);
  for (const [from, to] of assetPairs(root)) copyVerified(from, to);
  for (const [from, to] of [
    ["scripts/portable-node-launch.mjs", "launch.mjs"],
    ["scripts/portable-node-runtime.mjs", "runtime.mjs"],
    ["scripts/portable-demo-config.mjs", "portable-demo-config.mjs"],
    ["scripts/portable-node-config.mjs", "portable-node-config.mjs"],
    ["scripts/portable-node-artifact.mjs", "portable-node-artifact.mjs"],
    ["scripts/portable-node-guard.mjs", "portable-node-guard.mjs"],
    ["LICENSE", "LICENSE"],
    ["THIRD_PARTY_NOTICES.md", "THIRD_PARTY_NOTICES.md"],
  ]) {
    copyVerified(join(source, from), join(root, to));
  }
  meta.commands = { ...meta.commands, preview: "node ./launch.mjs" };
  writeFileSync(join(root, "nitro.json"), JSON.stringify(meta, null, 2) + "\n");
  const manifest = expectedManifest(root);
  writeFileSync(join(root, MANIFEST), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  verifyArtifact(root);
}

/** Integrity for trusted local artifacts, not a signature or authenticity proof. */
export function verifyArtifact(root) {
  try {
    requireDirectory(root);
    const path = join(root, MANIFEST);
    if (requireFile(path).size > 4_000_000) invalid();
    const recorded = JSON.parse(readFileSync(path, "utf8"));
    if (JSON.stringify(recorded) !== JSON.stringify(expectedManifest(root))) invalid();
    // Resolve the generated entry only after checking the complete artifact.
    return pathToFileURL(join(root, NODE_ENTRY));
  } catch {
    invalid();
  }
}
