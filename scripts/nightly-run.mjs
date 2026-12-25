/**
 * Runs the nightly job of docs/backup.yml on this computer, for the tests: the script of its first
 * step, exactly as it stands there, in a folder of its own and with what GitHub gives a step.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const WORKFLOW = readFileSync(new URL("../docs/backup.yml", import.meta.url), "utf8");

/** Ends well or not, and says which: `out` is all that it wrote. */
export const run = (command, args, options = {}) =>
  new Promise((resolve) =>
    execFile(command, args, { maxBuffer: 1 << 26, ...options }, (error, stdout, stderr) =>
      resolve({ code: error ? (error.code ?? 1) : 0, out: stdout + stderr }),
    ),
  );

/** GitHub writes a step's script into a file without an ending, and that decides how Node reads it. */
function script(folder) {
  const [, indented] = /shell: node \{0\}\n +run: \|\n([\s\S]*?)\n\n {6}- name:/.exec(WORKFLOW);
  const [indent] = /^ */.exec(indented);
  const file = join(folder, "0a1b2c3d");
  writeFileSync(file, indented.replaceAll(new RegExp(`^${indent}`, "gm"), ""));
  return file;
}

/** `github` answers when the run asks who it is. `flags` are for the Node that runs the script. */
export async function nightlyRun(folder, { site, github, env = {}, flags = [] }) {
  const cwd = mkdtempSync(join(folder, "night-"));
  const files = ["GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY"].map((name) => [name, join(cwd, name)]);
  for (const [, file] of files) writeFileSync(file, "");
  const { code, out } = await run(process.execPath, [...flags, script(cwd)], {
    cwd,
    env: {
      PATH: process.env.PATH,
      ...Object.fromEntries(files),
      SITE: site,
      KNOWN_UNREADABLE: "0",
      ACTIONS_ID_TOKEN_REQUEST_URL: `${github}/token?v=1`,
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "t",
      ...env,
    },
  });
  const [output, summary] = files.map(([, file]) => readFileSync(file, "utf8"));
  const kept = readdirSync(cwd).filter((name) => name.endsWith(".age"));
  const outputs = output.split("\n").flatMap((line) => (line ? [line.split(/=(.*)/s)] : []));
  return {
    code,
    out,
    summary,
    outputs: Object.fromEntries(outputs),
    kept,
    file: kept[0] && join(cwd, kept[0]),
  };
}
