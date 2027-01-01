import { lstatSync } from "node:fs";
import { join } from "node:path";

export const PORTABLE_HOST = "127.0.0.1";
export const PORTABLE_MODE = "development";
export const PORTABLE_DEFAULT_PORT = 8080;

const forwardedOsKeys = new Set(["SYSTEMROOT", "WINDIR", "TMP", "TEMP", "TMPDIR"]);
const fixedEnvironment = Object.freeze({
  NODE_ENV: PORTABLE_MODE,
  APERTURE_MODEL: "replay",
  VITE_AUTH_ENABLED: "false",
});

// Node 22's libuv fills absent Windows process variables from the parent
// (deps/uv/src/win/process.c, required_vars). Explicitly empty the required
// names outside our OS allowlist, rather than inheriting search/path/profile
// values. The worker verifies that these masks remain exactly empty.
const windowsMasks = Object.freeze({
  HOMEDRIVE: "",
  HOMEPATH: "",
  LOGONSERVER: "",
  PATH: "",
  SYSTEMDRIVE: "",
  USERDOMAIN: "",
  USERNAME: "",
  USERPROFILE: "",
});

export class PortableDemoError extends Error {}

export function portablePort(args) {
  if (args.length === 0) return PORTABLE_DEFAULT_PORT;
  if (args.length === 2 && args[0] === "--port" && /^[1-9][0-9]{3,4}$/.test(args[1])) {
    const port = Number(args[1]);
    if (port >= 1024 && port <= 65535) return port;
  }
  throw new PortableDemoError("Usage: npm run portable:demo [-- --port 1024-65535]");
}

function isDeploymentKey(key) {
  return (
    key === "DATABASE_URL" ||
    key === "APERTURE_DELETION_LEDGER_DATABASE_URL" ||
    key === "VERCEL" ||
    key.startsWith("VERCEL_") ||
    key.startsWith("GROK_")
  );
}

/** No spreads of the ambient environment: examine only known context and OS keys. */
export function portableEnvironment(source, platform = process.platform) {
  const result = { ...fixedEnvironment };
  for (const name of Object.keys(source)) {
    const key = name.toUpperCase();
    if (isDeploymentKey(key) && source[name] !== undefined && source[name] !== "") {
      throw new PortableDemoError(
        "The portable demo cannot run with database or deployment configuration. Use a clean local checkout and separate terminal.",
      );
    }
    if (forwardedOsKeys.has(key) && typeof source[name] === "string") {
      result[key] = source[name];
    }
  }
  return platform === "win32" ? { ...result, ...windowsMasks } : result;
}

// macOS may add this exact preference after spawn. Discard it only in the
// actual macOS worker, before its exact-key check; never accept it from a
// copied/test environment object or inherit arbitrary Core Foundation keys.
export function discardInjectedTextEncoding(source) {
  if (process.platform === "darwin" && source === process.env) {
    delete source.__CF_USER_TEXT_ENCODING;
  }
}

/**
 * TanStack Start loads dotenv from the project root independently of Vite's envDir.
 * Reject the exact development-mode paths by metadata, including dangling links
 * and non-regular files. Never open a file to inspect its contents.
 */
export function rejectDotenv(root, mode = PORTABLE_MODE) {
  if (mode !== "development" && mode !== "production") {
    throw new PortableDemoError("Unsupported portable environment mode.");
  }
  const names = [".env", ".env.local", `.env.${mode}`, `.env.${mode}.local`];
  for (const name of names) {
    try {
      if (!lstatSync(join(root, name), { throwIfNoEntry: false })) continue;
    } catch {
      // Failure to inspect the path is not evidence that it is absent.
    }
    throw new PortableDemoError(
      "The portable demo requires a checkout without local dotenv configuration. Use a separate clean checkout; leave your existing files unchanged.",
    );
  }
}

/** Called by the child before loading Vite, and again before application bootstrap. */
export function assertPortableEnvironment(source) {
  discardInjectedTextEncoding(source);
  const expected = portableEnvironment(source);
  const keys = Object.keys(source);
  if (
    keys.length !== Object.keys(expected).length ||
    keys.some((key) => !Object.hasOwn(expected, key) || source[key] !== expected[key])
  ) {
    throw new PortableDemoError("The portable demo did not receive its isolated environment.");
  }
}

export function reportPortableError(error) {
  console.error(
    "[portable-demo]",
    error instanceof PortableDemoError
      ? error.message
      : "Could not start the local replay demo. Check the installation and whether the loopback port is free.",
  );
}
