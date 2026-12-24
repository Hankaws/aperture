/**
 * What a run used, in words. What a provider did not report is said to be missing: it is
 * neither guessed nor left out.
 */
import { isProvider, providerLabel } from "../billing/plans.ts";
import type { ModelFigures, RunFigures } from "./figures.ts";
import { TraceLabel } from "./trace-label.ts";

const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("en-US");

const sum = (rows: ModelFigures[], field: "input" | "output" | "retries" | "unreported") =>
  rows.reduce((n, row) => n + row[field], 0);

/** "about $0.03", or why there is no such number. */
function costOf(rows: ModelFigures[]): string {
  if (rows.every(({ provider }) => provider === "local")) return "free";
  const known = rows.reduce((n, row) => n + (row.usd ?? 0), 0);
  // An agent may say what it cost, and never says what it used.
  const unsaid = rows.some(({ provider, usd, unreported }) =>
    provider === "agent" ? usd === null : unreported > 0,
  );
  const unlisted = rows.some(({ provider, usd }) => provider !== "agent" && usd === null);
  const partly = unsaid || unlisted;
  const cents = partly ? Math.floor(known * 100) : Math.round(known * 100);
  if (cents) return `${partly ? "at least" : "about"} $${(cents / 100).toFixed(2)}`;
  if (unlisted) return "not known";
  if (unsaid) return known ? "not fully reported" : "not reported";
  return known ? "under $0.01" : "free";
}

/** One line: "grok-4.5 · 12.4K tokens · about $0.03 · 1 retry · 42s". */
export function figuresLine({ models, ms = 0 }: RunFigures): string {
  const tokens = sum(models, "input") + sum(models, "output");
  const partly = sum(models, "unreported") > 0;
  const retries = sum(models, "retries");
  const cost = costOf(models);
  let used = tokens ? `${short.format(tokens)} tokens` : "no tokens used";
  if (partly) used = tokens ? `at least ${used}` : "tokens not reported";
  let paid = cost.startsWith("not ") ? `cost ${cost}` : cost;
  if (!tokens && !partly) paid = "";
  if (!tokens && cost === "not reported") {
    used = "tokens and cost not reported";
    paid = "";
  }
  return [
    models.length > 2 ? `${models.length} models` : models.map(({ model }) => model).join(" + "),
    used,
    paid,
    retries ? `${retries} ${retries === 1 ? "retry" : "retries"}` : "",
    TraceLabel.duration(ms),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Whose model it is. */
export function ownerOf({ provider }: ModelFigures): string {
  if (isProvider(provider)) return providerLabel(provider);
  if (provider === "custom") return "your own endpoint";
  return provider === "local" ? "on your computer" : "outside agent";
}

/** The figures of one model, each with its name. */
export function figuresRows(row: ModelFigures): Array<[name: string, value: string]> {
  const { provider, input, cached, output, calls, retries, unreported } = row;
  const rows: Array<[string, string]> = [];
  if (unreported && !input) rows.push(["Tokens", "not reported"]);
  else {
    const again = cached ? `, ${whole.format(cached)} of them from its cache` : "";
    rows.push(["Read", `${whole.format(input)} tokens${again}`]);
    rows.push(["Written", `${whole.format(output)} tokens`]);
  }
  if (provider !== "agent") {
    const again = retries ? `, ${whole.format(retries)} of them a retry` : "";
    rows.push(["Calls", `${whole.format(calls)}${again}`]);
  }
  rows.push(["Cost", costOf([row])]);
  return rows;
}

/** What to know about the numbers. */
export function figuresNotes({ models }: RunFigures): string[] {
  const agents = models.filter(({ provider }) => provider === "agent");
  const silent = sum(models, "unreported") - sum(agents, "unreported");
  const notes: string[] = [];
  if (silent === 1)
    notes.push("1 call broke off or did not say what it used, so the real figures may be higher.");
  if (silent > 1)
    notes.push(
      `${silent} calls broke off or did not say what they used, so the real figures may be higher.`,
    );
  if (agents.length)
    notes.push(
      "The agent runs on its own server. It can say what a run cost, not how many tokens it used.",
    );
  if (models.some(({ provider }) => isProvider(provider)))
    notes.push(
      "The cost is worked out from what the provider reported and its list prices. Its bill is what counts.",
      "Your session cap and a project's cost limit count a fixed amount for each run instead.",
    );
  return notes;
}
