/**
 * Offline only. Pass groups of three arguments per run:
 * node scripts/compare-agent-costs.mjs a.log 2 8 b.log 3 9
 * Example numbers are hypothetical USD per million input and output tokens.
 * Use logs from the same checkout with --report. Keep raw logs private.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { positionals: args } = parseArgs({ allowPositionals: true });
const prefix = "BENCH_REPORT ";
const valid = (n) => Number.isSafeInteger(n) && n >= 0;
function rate(raw) {
  if (!/^\d+(\.\d+)?$/.test(raw) || !Number.isFinite(Number(raw))) throw Error("Invalid USD rate");
  return Number(raw);
}
function compare() {
  if (!args.length || args.length % 3)
    throw Error("Supply log, input rate and output rate for each run");
  const rows = [];
  let reference;
  for (let i = 0; i < args.length; i += 3) {
    const lines = readFileSync(args[i], "utf8")
      .split(/\r?\n/)
      .filter((l) => l.startsWith(prefix));
    if (lines.length !== 1) throw Error("Expected one BENCH_REPORT line per log");
    let run;
    try {
      run = JSON.parse(lines[0].slice(prefix.length));
    } catch {
      throw Error("Malformed report");
    }
    const { provider, model, suite, limit, selected, results } = run;
    if (
      !["anthropic", "openai", "gemini"].includes(provider) ||
      typeof model !== "string" ||
      !model ||
      !/^[0-9a-f]{64}$/.test(suite) ||
      !valid(limit) ||
      !limit ||
      !valid(selected) ||
      !selected ||
      !Array.isArray(results) ||
      results.length !== selected
    )
      throw Error("Invalid or incomplete run. Check for skipped tasks.");
    const ids = new Set();
    let input = 0,
      output = 0,
      finished = 0;
    for (const r of results) {
      if (
        typeof r.id !== "string" ||
        !r.id ||
        ids.has(r.id) ||
        typeof r.finished !== "boolean" ||
        !valid(r.inputTokens) ||
        !valid(r.outputTokens) ||
        !r.inputTokens ||
        !r.outputTokens
      )
        throw Error("Missing usage or invalid task result");
      ids.add(r.id);
      input += r.inputTokens;
      output += r.outputTokens;
      if (r.finished) finished++;
    }
    const key = JSON.stringify([suite, limit, ...ids]);
    reference ??= key;
    if (key !== reference) throw Error("Different tasks, order or token limits");
    const usd = (input * rate(args[i + 1]) + output * rate(args[i + 2])) / 1e6;
    if (!Number.isFinite(usd)) throw Error("Cost out of range");
    rows.push({
      provider,
      model,
      finished,
      selected,
      input,
      output,
      estimatedUSD: usd,
      usdPerSuccess: finished ? usd / finished : null,
    });
  }
  console.log(JSON.stringify(rows, null, 2));
}
try {
  compare();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
