import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  unlinkSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  portableEnvironment,
  portablePort,
  rejectDotenv,
  PortableDemoError,
} from "./portable-demo-config.mjs";

export const NODE_OUTPUT_KEY = "APERTURE_PORTABLE_NODE_OUTPUT";
export const NODE_PORT_KEY = "APERTURE_PORTABLE_NODE_PORT";
export const NODE_PRESET = "node-middleware";
export const NODE_ENTRY = "server/index.mjs";

function refuse(message) {
  throw new PortableDemoError(message);
}

// Node 22's libuv fills absent Windows process variables from the parent
// (deps/uv/src/win/process.c, required_vars). Explicit empty values prevent
// inheriting its search path or profile. Keep the child's exact-key check.
const windowsMasks = {
  HOMEDRIVE: "",
  HOMEPATH: "",
  LOGONSERVER: "",
  PATH: "",
  SYSTEMDRIVE: "",
  USERDOMAIN: "",
  USERNAME: "",
  USERPROFILE: "",
};

export function nodeEnvironment(source, platform = process.platform) {
  const env = { ...portableEnvironment(source), NODE_ENV: "production" };
  return platform === "win32" ? { ...env, ...windowsMasks } : env;
}

export function assertNodeEnvironment(source, marker) {
  // macOS adds this preference after spawn, even with an explicit environment.
  // Discard it in the actual child before checking the full set of keys. Never
  // forward a parent value or accept arbitrary Core Foundation settings.
  if (process.platform === "darwin" && source === process.env) {
    delete source.__CF_USER_TEXT_ENCODING;
  }
  const expected = nodeEnvironment(source);
  const value = source[marker];
  if (typeof value !== "string" || value.length === 0) {
    refuse("The standalone replay requires its isolated launcher.");
  }
  expected[marker] = value;
  if (marker === NODE_OUTPUT_KEY) {
    expected.XDG_CONFIG_HOME = join(dirname(value), "config");
  }
  const keys = Object.keys(source);
  if (
    keys.length !== Object.keys(expected).length ||
    keys.some((key) => !Object.hasOwn(expected, key) || source[key] !== expected[key])
  ) {
    refuse("The standalone replay did not receive its isolated environment.");
  }
  return value;
}

export function nodeRuntimePort(source) {
  return portablePort(["--port", assertNodeEnvironment(source, NODE_PORT_KEY)]);
}

function metadata(path) {
  try {
    return lstatSync(path, { throwIfNoEntry: false });
  } catch {
    refuse("Could not safely inspect a standalone build path.");
  }
}

function directory(path, create = false) {
  let stat = metadata(path);
  if (!stat && create) {
    try {
      mkdirSync(path);
    } catch {
      refuse("Could not create a fresh standalone build directory.");
    }
    stat = metadata(path);
  }
  if (!stat?.isDirectory() || stat.isSymbolicLink()) {
    refuse("Standalone builds require real directories, not symlinks or other files.");
  }
}

function absent(path) {
  if (metadata(path))
    refuse("A standalone build path already exists. Use a fresh disposable checkout.");
}

/** The pinned TanStack and Nitro plugins both bypass Vite's envDir setting. */
export function rejectNodeBuildInputs(root) {
  rejectDotenv(root, "production");
  // c12 also auto-discovers executable Nitro config below this directory.
  // Do not inspect its contents or follow a link to it.
  if (metadata(join(root, ".config"))) {
    refuse("Standalone builds require a checkout without additional Nitro configuration.");
  }
  for (const name of readdirSync(root)) {
    if (/^nitro\.config(?:\.|$)/i.test(name) || /^\.nitrorc(?:\.|$)/i.test(name)) {
      refuse("Standalone builds require a checkout without additional Nitro configuration.");
    }
  }
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (Object.hasOwn(pkg, "nitro")) {
    refuse("Standalone builds require a checkout without additional Nitro configuration.");
  }
  directory(join(root, "node_modules"));
}

export function preflightNodeBuild(root) {
  rejectNodeBuildInputs(root);
  const modules = join(root, "node_modules");
  const nitro = join(modules, ".nitro");
  if (metadata(nitro)) {
    directory(nitro);
    absent(join(nitro, "last-build.json"));
  }
}

function artifactParent(root, create = false) {
  const artifacts = join(realpathSync(root), "artifacts");
  directory(artifacts, create);
  const parent = join(artifacts, "portable-node");
  directory(parent, create);
  return parent;
}

export function allocateNodeOutput(root) {
  const parent = artifactParent(root, true);
  const folder = mkdtempSync(join(parent, "build-"));
  mkdirSync(join(folder, "config"));
  return join(folder, "output");
}

/** Only a fresh, empty, generated container inside this checkout is eligible for Nitro's cleanup. */
function outputContainer(root, output) {
  const parent = artifactParent(root);
  const folder = dirname(output);
  if (
    resolve(output) !== output ||
    dirname(folder) !== parent ||
    !/^build-[A-Za-z0-9]{6}$/.test(basename(folder)) ||
    basename(output) !== "output"
  ) {
    refuse("The standalone output must be a fresh generated artifact directory.");
  }
  directory(folder);
  const config = join(folder, "config");
  directory(config);
  if (readdirSync(config).length !== 0) {
    refuse("The standalone configuration directory is not empty.");
  }
  return folder;
}

export function validateNodeOutput(root, output) {
  const folder = outputContainer(root, output);
  const entries = readdirSync(folder);
  if (entries.length !== 1 || entries[0] !== "config") {
    refuse("The standalone output container is not empty.");
  }
  absent(output);
  return output;
}

/** Nitro may have created its own output already; no other path may appear. */
export function validateActiveNodeOutput(root, output) {
  const folder = outputContainer(root, output);
  if (readdirSync(folder).some((entry) => entry !== "config" && entry !== "output")) {
    refuse("The standalone output container has unexpected files.");
  }
  if (metadata(output)) directory(output);
}

/**
 * Default Vercel configuration is unchanged. The internal opt-in is accepted
 * only from the isolated build worker and before Nitro touches its output.
 */
export function portableNitroOptions(root, command, isPreview, source) {
  if (!Object.hasOwn(source, NODE_OUTPUT_KEY)) return {};
  if (command !== "build" || isPreview) {
    refuse("The standalone build option is only available to the build worker.");
  }
  const output = assertNodeEnvironment(source, NODE_OUTPUT_KEY);
  preflightNodeBuild(root);
  validateNodeOutput(root, output);
  return {
    preset: NODE_PRESET,
    serveStatic: true,
    output: { dir: output, serverDir: join(output, "server"), publicDir: join(output, "public") },
  };
}

/** Remove only the preview pointer created by this verified build, never a prior one. */
export function clearNodePreviewPointer(root, output) {
  directory(join(root, "node_modules"));
  const nitro = join(root, "node_modules", ".nitro");
  if (!metadata(nitro)) return;
  directory(nitro);
  const pointer = join(nitro, "last-build.json");
  const stat = metadata(pointer);
  if (!stat) return;
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 4096) {
    refuse("The Nitro preview pointer is not this build's pointer; it was left untouched.");
  }
  const document = JSON.parse(readFileSync(pointer, "utf8"));
  if (typeof document.outputDir !== "string" || resolve(pointer, document.outputDir) !== output) {
    refuse("The Nitro preview pointer is not this build's pointer; it was left untouched.");
  }
  unlinkSync(pointer);
}

export function reportNodeError(error) {
  console.error(
    "[portable-node]",
    error instanceof PortableDemoError
      ? error.message
      : "The standalone replay could not complete. Check the installation, artifact integrity, and local port.",
  );
}
