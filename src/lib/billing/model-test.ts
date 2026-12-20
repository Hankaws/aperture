/**
 * Testing a model key from Settings: one tiny request with the saved key (or
 * the custom endpoint), so a missing, wrong or unreadable key shows up there,
 * with what to do, before a chat or a run fails on it. Pure, for tests: the
 * server function is `model-test.api.ts`.
 */
import type { ChatMessage } from "../agent/complete.server.ts";
import { explainModel, explainSlow, explainTls } from "./link-check.ts";

/** What a test asks: as little as a model can answer. */
export const TEST_MESSAGES: ChatMessage[] = [
  { role: "system", content: "This is a connection test. Answer with the single word OK." },
  { role: "user", content: "Say OK." },
];

/** How long a test waits for an answer. */
export const TEST_TIMEOUT_MS = 30_000;

export type ModelTest = { ok: true; ms: number; note?: string } | { ok: false; error: string };

/** The first sentence, then the rest. A decimal point is not a sentence. */
function splitSentences(text: string): { lead: string; rest: string | null } {
  const match = /^(.*?[.!?])(?:\s+)(?=[A-Z])/.exec(text);
  if (!match) return { lead: text, rest: null };
  const rest = text.slice(match[0].length).trim();
  return { lead: match[1]!, rest: rest || null };
}

/** What Settings shows under a tested key: the result, then the advice. */
export function testView(result: ModelTest): {
  tone: "ok" | "warn" | "bad";
  lead: string;
  rest: string | null;
} {
  if (!result.ok) return { tone: "bad", ...splitSentences(result.error) };
  const seconds = result.ms / 1000;
  const lead = `Works: it answered in ${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s.`;
  const rest = result.note ?? explainSlow(result.ms);
  return { tone: rest ? "warn" : "ok", lead, rest };
}

/** A test's result, as one line. */
export function testLine(result: ModelTest): string {
  const view = testView(result);
  return view.rest ? `${view.lead} ${view.rest}` : view.lead;
}

/** An error from a test that ran out of time, said plainly. */
export function testError(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError")
    return `No answer in ${TEST_TIMEOUT_MS / 1000} s. The endpoint may be down, or too slow for the model. Pick a smaller model, or an endpoint closer to you.`;
  return (
    explainTls(error) ??
    explainModel(error) ??
    (error instanceof Error && error.message ? error.message : "The model could not answer.")
  );
}
