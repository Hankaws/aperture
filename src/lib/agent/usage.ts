/**
 * What a provider says one call used, read from its response. The bot stops at its
 * budget by these numbers, a project's daily token limit is settled with them, and
 * `figures.ts` adds them up for the person who started the run.
 */
import { isRecord } from "../guards.ts";

export type TokenUsage = {
  /** Every prompt token the provider read, cached or not. */
  input: number;
  /** Every token the model wrote, those it thought with too. */
  output: number;
  /** Of `input`, what was read back from the provider's cache, for less. */
  cached?: number;
  /** Of `input`, what was put into that cache, which can cost more. */
  written?: number;
  /** What the provider itself says the call cost, in dollars. */
  usd?: number;
  /** The model that answered, where that may be another than the one that was asked. */
  model?: string;
};

const amount = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
/** Budgets add tokens up in whole numbers, so nothing else counts as some. */
const count = (value: unknown) => (Number.isSafeInteger(value) ? Math.max(0, Number(value)) : 0);
const part = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
/** A model's name as a provider gives it, or nothing when it is not one. */
const modelName = (value: unknown) =>
  typeof value === "string" && /^[\w.:@+/~-]{1,120}$/.test(value) ? value : undefined;

/** Leaves out what was not said. A server that says it read nothing has said nothing: no request is empty. */
function told(usage: TokenUsage): TokenUsage | undefined {
  if (!usage.input) return undefined;
  const { input, output, cached, written, usd, model } = usage;
  return {
    input,
    output,
    ...(cached ? { cached } : {}),
    ...(written ? { written } : {}),
    ...(usd === undefined ? {} : { usd }),
    ...(model ? { model } : {}),
  };
}

/** xAI's price, or OpenRouter's. Another server may mean anything by `cost`. */
function price(usage: Record<string, unknown>, openRouter: boolean): number | undefined {
  const ticks = amount(usage.cost_in_usd_ticks);
  if (ticks !== undefined) return ticks / 1e10;
  const cost = openRouter ? amount(usage.cost) : undefined;
  if (cost === undefined || !usage.is_byok) return cost;
  // The person's own key for the provider behind it: that provider bills them besides.
  return cost + (amount(part(usage.cost_details).upstream_inference_cost) ?? 0);
}

/** `usage` from an OpenAI-compatible chat response (OpenAI, xAI, Gemini, DeepSeek, custom). */
export function openAiUsage(
  data: { usage?: unknown; model?: unknown },
  openRouter = false,
): TokenUsage | undefined {
  const usage = part(data.usage);
  const details = part(usage.prompt_tokens_details);
  const input = count(usage.prompt_tokens);
  return told({
    input,
    // xAI and Gemini leave the thinking out of `completion_tokens`, but not out of the total.
    output: Math.max(count(usage.completion_tokens), count(usage.total_tokens) - input),
    cached: count(details.cached_tokens),
    written: count(details.cache_write_tokens),
    usd: price(usage, openRouter),
    model: openRouter ? modelName(data.model) : undefined,
  });
}

/**
 * `usage` from an Anthropic message, which counts cache reads and writes apart from the
 * input. When Claude declined a request and another model answered it, every try is
 * listed: those that wrote something count too. One declined before it wrote anything is
 * left out, because Anthropic charges for few of those and does not say which.
 */
export function anthropicUsage(data: { usage?: unknown; model?: unknown }): TokenUsage | undefined {
  const usage = part(data.usage);
  const tries = Array.isArray(usage.iterations) ? usage.iterations.map(part) : [];
  const counted = tries.length
    ? tries.filter((each, i) => count(each.output_tokens) || i === tries.length - 1)
    : [usage];
  const sum = (field: string) => counted.reduce((n, each) => n + count(each[field]), 0);
  const cached = sum("cache_read_input_tokens");
  const written = sum("cache_creation_input_tokens");
  return told({
    input: sum("input_tokens") + cached + written,
    output: sum("output_tokens"),
    cached,
    written,
    model: modelName(data.model),
  });
}
