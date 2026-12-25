import type { ProviderId } from "@/lib/billing/plans";
import { MARK } from "@/lib/security/redact";
import { openaiCompatBase, type EngineId } from "./complete.server";

type Cfg = { provider: EngineId; apiKey: string; base?: string; model?: string };

/** A short answer that ends with the line. */
const LINE = { temperature: 0.05, max_tokens: 40, stop: ["\n"] };

/**
 * Cheap, low-latency models only, told not to think first where they would.
 * OpenAI's and xAI's reasoning models do not take `stop`; `cleanCompletion`
 * keeps the first line either way.
 */
function tabRequest(provider: Exclude<ProviderId, "anthropic">): Record<string, unknown> {
  if (provider === "openai")
    return {
      model: "gpt-6-luna",
      reasoning_effort: "none",
      temperature: 0.05,
      max_completion_tokens: 40,
    };
  // Google's models think before they answer, and that counts toward the limit. This one
  // thinks the least. No `stop`: a line break in its thoughts could end the reply.
  if (provider === "gemini") return { model: "gemini-3.5-flash-lite", max_tokens: 256 };
  if (provider === "deepseek")
    return { model: "deepseek-flash", thinking: { type: "disabled" }, ...LINE };
  return { model: "grok-4.3", reasoning_effort: "none", temperature: 0.05, max_tokens: 40 };
}

function cleanCompletion(text: string, prefix: string, suffix: string): string {
  let next = text.replace(/\r/g, "");
  if (next.startsWith("```")) {
    next = next.replace(/^```[a-zA-Z0-9]*\n?/, "").replace(/```[\s\S]*$/, "");
  }
  const line = (next.split("\n")[0] ?? "").replace(/^\s+/, "").slice(0, 160);
  // The mark of a hidden value is no code.
  if (!line || MARK.test(line)) return "";
  if (suffix.startsWith(line)) return "";
  const lastLine = prefix.split("\n").pop() ?? "";
  if (lastLine.endsWith(line)) return "";
  return line;
}

export async function completeTab(
  cfg: Cfg,
  input: { path: string; prefix: string; suffix: string },
  signal?: AbortSignal,
): Promise<string> {
  const { prefix, suffix } = input;
  const prompt = [
    "You complete code at the cursor. Return ONLY the characters to insert.",
    "Do not repeat PREFIX. Do not use markdown. One line max. No explanation.",
    `File: ${input.path}`,
    "PREFIX:",
    prefix,
    "SUFFIX:",
    suffix || "(end of file)",
  ].join("\n");

  if (cfg.provider === "anthropic") {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": cfg.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-5-5",
        // It thinks unless told not to, and that would use up the few tokens a line needs.
        thinking: { type: "disabled" },
        max_tokens: 56,
        // No temperature: it refuses one. No stop at the line's end: Anthropic refuses a stop
        // sequence of only white space.
        messages: [{ role: "user", content: prompt }],
      }),
      signal,
    });
    if (!res.ok) throw new Error("Tab unavailable");
    const data = (await res.json()) as { content?: Array<{ text?: string }> };
    return cleanCompletion(data.content?.map((b) => b.text ?? "").join("") ?? "", prefix, suffix);
  }

  if (cfg.provider === "replay") return "";

  if (cfg.provider === "custom") {
    if (!cfg.base || !cfg.model) return "";
    const { customEndpointFetch } = await import("./custom-endpoint.server");
    const base = cfg.base;
    const request = { model: cfg.model, ...LINE };
    return openaiTab(base, request, cfg.apiKey, prefix, suffix, prompt, signal, (init) =>
      customEndpointFetch(base, "/chat/completions", init),
    );
  }

  return openaiTab(
    openaiCompatBase(cfg.provider),
    tabRequest(cfg.provider),
    cfg.apiKey,
    prefix,
    suffix,
    prompt,
    signal,
  );
}

async function openaiTab(
  base: string,
  request: Record<string, unknown>,
  apiKey: string,
  prefix: string,
  suffix: string,
  prompt: string,
  signal?: AbortSignal,
  /** Sends the request instead of a plain fetch: a custom endpoint pins its checked addresses. */
  post?: (init: RequestInit) => Promise<{ response: Response; close: () => Promise<void> }>,
): Promise<string> {
  const init: RequestInit = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({ ...request, messages: [{ role: "user", content: prompt }] }),
    signal,
    redirect: "manual",
  };
  const sent = post
    ? await post(init)
    : { response: await fetch(`${base}/chat/completions`, init), close: async () => {} };
  const res = sent.response;
  try {
    if (!res.ok) throw new Error("Tab unavailable");
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return cleanCompletion(data.choices?.[0]?.message?.content ?? "", prefix, suffix);
  } finally {
    await sent.close();
  }
}
