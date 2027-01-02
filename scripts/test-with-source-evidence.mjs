import { spawnSync } from "node:child_process";
import { readFileSync, lstatSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
const expected =
  'node --experimental-strip-types --test "scripts/**/*.test.mjs" "src/**/*.test.ts" "packages/*/src/**/*.test.ts"';
const root = fileURLToPath(new URL("..", import.meta.url));
const glob = ["scripts/**/*.test.mjs", "src/**/*.test.ts", "packages/*/src/**/*.test.ts"];
function main() {
  if (
    process.argv.length !== 2 ||
    !process.env.RUNNER_TEMP ||
    /--test-reporter(?:[= ]|$)|--test-reporter-destination(?:[= ]|$)/.test(
      process.env.NODE_OPTIONS ?? "",
    )
  )
    throw new Error();
  if (JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts.test !== expected)
    throw new Error();
  const temp = resolve(process.env.RUNNER_TEMP);
  if (!lstatSync(temp).isDirectory() || realpathSync(temp) !== temp) throw new Error();
  const output = join(temp, "aperture-source-test-evidence.json");
  try {
    lstatSync(output);
    throw new Error("Output exists");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const reporter = pathToFileURL(join(root, "scripts/source-test-reporter.mjs")).href;
  const child = spawnSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--test",
      "--test-reporter=tap",
      "--test-reporter-destination=stdout",
      "--test-reporter=" + reporter,
      "--test-reporter-destination=" + output,
      ...glob,
    ],
    {
      cwd: root,
      stdio: "inherit",
      shell: false,
      env: { ...process.env, APERTURE_TEST_EVIDENCE_FULL: "1" },
    },
  );
  if (child.error || child.status === null) return 1;
  return child.status;
}
try {
  process.exitCode = main();
} catch {
  console.error("Source test evidence setup refused.");
  process.exitCode = 1;
}
