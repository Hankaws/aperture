/**
 * What the agent's models cost, for the estimate under a run: the providers' list prices
 * in dollars for a million tokens, read on 23 December 2026. A price that comes with the
 * reply (xAI's, OpenRouter's) goes before these. xAI and OpenAI charge more for very long
 * prompts, which the agent never sends (`compact.ts`).
 *
 * docs.grok.com/developers/pricing, developers.openai.com/api/docs/pricing,
 * platform.claude.com/docs/en/about-claude/pricing, ai.google.dev/gemini-api/docs/pricing,
 * api-docs.deepseek.com/quick_start/pricing
 */
import type { TokenUsage } from "./usage.ts";

type Price = {
  input: number;
  output: number;
  /** Input read back from the provider's cache. */
  cached: number;
  /** Input put into it, where that costs more than other input. */
  written?: number;
};

const PRICES: Record<string, Price> = {
  "grok-4.5": { input: 2, output: 6, cached: 0.3 },
  "gpt-6-sol": { input: 2, output: 10, cached: 0.2, written: 2.5 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75, cached: 0.075 },
  "deepseek-flash": { input: 0.15, output: 0.6, cached: 0.003 },
  "claude-opus-5-5": { input: 4, output: 20, cached: 0.2, written: 5 },
  // Those that answer what Opus 5.5 declines (`complete.server.ts`).
  "claude-opus-5": { input: 5, output: 25, cached: 0.5, written: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cached: 0.5, written: 6.25 },
};

/** When a price above doubles. */
function twice(model: string, at: Date): boolean {
  if (model === "gemini-3.8-flash") return at.getUTCFullYear() >= 2027;
  if (model !== "deepseek-flash") return false;
  // DeepSeek's busy hours on weekdays, in UTC. It leaves out Chinese holidays, this does not.
  const hour = at.getUTCHours();
  const busy = (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
  return busy && at.getUTCDay() >= 1 && at.getUTCDay() <= 5;
}

/** Dollars for one call, or null for a model that has no price here. */
export function listPrice(model: string, usage: TokenUsage, at = new Date()): number | null {
  const price = Object.hasOwn(PRICES, model) ? PRICES[model] : undefined;
  if (!price) return null;
  const { input, output, cached = 0, written = 0 } = usage;
  const plain = Math.max(0, input - cached - written);
  const dollars =
    (plain * price.input +
      cached * price.cached +
      written * (price.written ?? price.input) +
      output * price.output) /
    1_000_000;
  return twice(model, at) ? dollars * 2 : dollars;
}
