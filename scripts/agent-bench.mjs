/**
 * The agent benchmark: does the agent finish the job? (src/lib/bench/agent)
 *
 *   npm run bench:agent                 a scripted model, free, held to the saved baseline
 *   npm run bench:agent -- --update     the same, and saves the result as the baseline
 *   npm run bench:agent -- --real anthropic --max-tokens 400000 [--only id,id]
 *
 * Add --extended to --real for 50 tasks (12 original and 38 small helper functions).
 * --report appends a BENCH_REPORT JSON line for scripts/compare-agent-costs.mjs.
 * --real spends money on your own key, read from APERTURE_BENCH_KEY. It never runs in CI
 * and needs a limit: no model call starts once the run has used --max-tokens.
 * A real run exits 1 if any selected task fails or is skipped, including for lack of tokens.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { build } from "rolldown";

const root = fileURLToPath(new URL("..", import.meta.url));
const baselinePath = join(root, "src/lib/bench/agent/baseline.json");

function fail(message) {
  console.error(message);
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    report: { type: "boolean" },
    extended: { type: "boolean" },
    update: { type: "boolean" },
    real: { type: "string" },
    "max-tokens": { type: "string" },
    only: { type: "string" },
  },
});
const provider = values.real;
const limit = Number(values["max-tokens"]);
const key = process.env.APERTURE_BENCH_KEY;
// Out of reach of everything started from here.
delete process.env.APERTURE_BENCH_KEY;
if (values.report && !["anthropic", "openai", "gemini"].includes(provider))
  fail("--report requires --real anthropic, openai or gemini.");
if (values.extended && !provider) fail("--extended requires --real.");
if (provider) {
  if (process.env.CI) fail("Real models do not run in CI.");
  if (!Number.isSafeInteger(limit) || limit <= 0)
    fail("--real needs a limit: --max-tokens <number>.");
  if (!key) fail("--real needs your key in APERTURE_BENCH_KEY.");
  if (values.update) fail("The baseline is for the scripted model only.");
}

/** The loop uses the app's `@/` paths, which only a bundler resolves. */
async function load() {
  const cache = join(root, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "agent-bench-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  await build({
    input: {
      drive: join(root, "src/lib/bench/agent/drive.ts"),
      baseline: join(root, "src/lib/bench/agent/baseline.ts"),
    },
    platform: "node",
    cwd: root,
    external: ["typescript"],
    output: {
      dir,
      format: "esm",
      entryFileNames: "[name].mjs",
      chunkFileNames: "[name]-[hash].mjs",
    },
    logLevel: "silent",
  });
  const from = (name) => import(pathToFileURL(join(dir, name)).href);
  return { ...(await from("drive.mjs")), ...(await from("baseline.mjs")) };
}

const {
  AGENT_TASKS: original,
  EXTRA_TASKS,
  baselineOf,
  drops,
  modelOf,
  providerModel,
  runTask,
  scriptedModel,
} = await load();
const AGENT_TASKS = values.extended ? [...original, ...EXTRA_TASKS] : original;
const only = values.only?.split(",");
const unknown = only?.filter((id) => !AGENT_TASKS.some((task) => task.id === id));
if (unknown?.length) fail(`No such task: ${unknown.join(", ")}`);
const tasks = AGENT_TASKS.filter((task) => !only || only.includes(task.id));

const results = [];
let used = 0;
for (const task of tasks) {
  if (provider && used >= limit) {
    console.log(`  not run    ${task.id}: the token limit is spent`);
    continue;
  }
  const result = await runTask(
    root,
    task,
    { provider: provider ?? "replay", apiKey: key ?? "" },
    provider ? providerModel : scriptedModel(task.id),
    provider ? limit - used : Infinity,
  );
  used += result.inputTokens + result.outputTokens;
  results.push(result);
  console.log(
    `  ${result.finished ? "finished  " : "UNFINISHED"} ${task.id.padEnd(18)} ${String(result.modelCalls).padStart(2)} calls  ${result.retries} retries  ${String(result.inputTokens).padStart(6)} in  ${String(result.outputTokens).padStart(5)} out  ${(result.ms / 1000).toFixed(1)} s`,
  );
  for (const line of result.why) console.log(`             ${line}`);
  // A limit cannot be kept on numbers the provider does not give.
  if (provider && result.unreported) fail("Stopped: the provider does not report its token use.");
}

const finished = results.filter((result) => result.finished).length;
console.log(
  `${provider ?? "Scripted model"}: finished ${finished} of ${tasks.length} tasks, ${used} tokens${provider ? "" : " (estimated)"}.`,
);
if (values.report) {
  // Exclude provider errors, prompts, answers and credentials from the record.
  const report = {
    provider,
    model: modelOf(provider),
    suite: createHash("sha256").update(JSON.stringify(tasks)).digest("hex"),
    limit,
    selected: tasks.length,
    results: results.map(({ id, finished, inputTokens, outputTokens }) => ({
      id,
      finished,
      inputTokens,
      outputTokens,
    })),
  };
  console.log("BENCH_REPORT " + JSON.stringify(report));
}
if (provider) {
  if (finished !== tasks.length) {
    const skipped = tasks.length - results.length;
    console.error(
      `Incomplete benchmark: ${results.length - finished} unfinished, ${skipped} skipped.`,
    );
    process.exitCode = 1;
  }
} else {
  if (values.update) {
    if (only) fail("--update needs every task.");
    writeFileSync(baselinePath, `${JSON.stringify(baselineOf(results), null, 2)}\n`);
  } else {
    const saved = JSON.parse(readFileSync(baselinePath, "utf8"));
    const worse = drops(
      results,
      only ? Object.fromEntries(only.map((id) => [id, saved[id]])) : saved,
    );
    if (worse.length)
      fail(
        `Worse than the baseline:\n  ${worse.join("\n  ")}\nIf that is intended, run npm run bench:agent -- --update and say why in the pull request.`,
      );
  }
}
