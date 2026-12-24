/**
 * What the rehearsals on a real PostgreSQL server share: databases made for one
 * run, and the built app serving one of them on loopback. Build first.
 */
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import pg from "pg";
import { previewAnnounced, stop, waitFor } from "./smoke-projects.mjs";
import { stagingUrl } from "./staging-db.mjs";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const SCHEDULE_SECRET = randomBytes(24).toString("hex");
export const tag = randomBytes(4).toString("hex");
export const run = promisify(execFile);
const base = stagingUrl();
const made = [];
const servers = [];

export const admin = new pg.Client({ connectionString: base.href });
await admin.connect();

export async function database(name) {
  const url = new URL(base);
  url.hostname = "127.0.0.1";
  url.pathname = `/aperture_${name}_${tag}`;
  await admin.query(`create database ${url.pathname.slice(1)}`);
  made.push(url.pathname.slice(1));
  return url;
}

export async function query(url, text) {
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    return await client.query(text);
  } finally {
    await client.end();
  }
}

/** What a deploy does to the database first, with the migrations of the checkout at `root`. */
export const migrate = (url, root = ROOT) =>
  run("node", ["--experimental-strip-types", "scripts/migrate.mjs"], {
    cwd: root,
    env: { PATH: process.env.PATH, DATABASE_URL: url.href },
  });

/** Migrates the database and serves it. Returns the address, the server's last output and a way to kill it. */
export async function serve(port, url, extra = {}, root = ROOT) {
  const at = `http://127.0.0.1:${port}`;
  await migrate(url, root);
  const child = spawn(
    "npm",
    ["run", "preview", "--", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    {
      cwd: root,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CI: "true",
        DATABASE_URL: url.href,
        BETTER_AUTH_URL: at,
        BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
        APERTURE_SECRETS_KEY: randomBytes(32).toString("hex"),
        VITE_AUTH_ENABLED: "true",
        APERTURE_MODEL: "replay",
        APERTURE_SCHEDULE_SECRET: SCHEDULE_SECRET,
        ...extra,
      },
    },
  );
  servers.push(child);
  let log = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => (log = (log + chunk).slice(-4000)));
  await waitFor("The server did not start", async () => {
    assert(child.exitCode === null, log);
    assert(previewAnnounced(log, port));
  });
  /** Ends it at once, as a crash or a host's time limit does. */
  const kill = () => process.kill(-child.pid, "SIGKILL");
  return { at, log: () => log, kill };
}

export async function cleanUp() {
  await Promise.all(servers.map((server) => stop(server)));
  for (const name of made) await admin.query(`drop database ${name} with (force)`);
}
