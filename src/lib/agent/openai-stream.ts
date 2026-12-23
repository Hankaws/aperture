/**
 * Reading an OpenAI-compatible streamed chat completion: the `data:` lines of
 * a server-sent event stream, and the text and tool calls they add up to.
 * Shared by the server's model clients and the browser's, for a local model.
 */
import type { ChatMessage, Completion } from "./complete.server";
import { callArgs } from "./parallel.ts";
import { errorInReply, ProviderFailure, replyLost, type Replier } from "./provider-failure.ts";

/** Every `data:` line, OpenAI's closing `[DONE]` too. */
export async function* iterateSseData(res: Response): AsyncGenerator<string> {
  const reader = res.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (data) yield data;
      }
    }
  } finally {
    // Hang up when the caller stops reading early. After the end this does nothing.
    reader.cancel().catch(() => undefined);
  }
  const tail = buffer.trim();
  if (tail.startsWith("data:")) {
    const data = tail.slice(5).trim();
    if (data) yield data;
  }
}

type Delta = {
  content?: string | null;
  tool_calls?: Array<{
    index?: number;
    id?: string;
    function?: { name?: string; arguments?: string };
    extra_content?: unknown;
  }>;
};

/** What the reason a reply ended means for it. */
export function settle(
  reply: Completion,
  reason: string | null | undefined,
  from: Replier,
): Completion {
  if (reason === "content_filter")
    throw new ProviderFailure(
      "declined",
      `The content filter of ${from.who} stopped this reply. Rephrase the task, or pick another model.`,
    );
  if (reason === "error") throw replyLost(from);
  return reason === "length" ? { ...reply, cut: true } : reply;
}

/**
 * The text (passed on as it arrives) and tool calls of one streamed completion. A reply
 * that breaks off is an error: taken as whole, it would end the turn with half an answer.
 */
export async function readOpenAiStream(
  res: Response,
  onText: (delta: string) => void,
  from: Replier,
): Promise<Completion> {
  const acc: Completion = { content: "" };
  const calls: NonNullable<ChatMessage["tool_calls"]> = [];
  let reason: string | null = null;
  let ended = false;
  let begun = false;
  let torn = false;
  for await (const payload of iterateSseData(res)) {
    if (payload === "[DONE]") {
      ended = true;
      continue;
    }
    let json: {
      error?: unknown;
      choices?: Array<{ delta?: Delta; finish_reason?: string | null }>;
    };
    try {
      json = JSON.parse(payload) as typeof json;
      torn = false;
    } catch {
      torn = true;
      continue;
    }
    if (json.error) throw errorInReply(from, json, begun);
    begun = true;
    const choice = json.choices?.[0];
    reason = choice?.finish_reason ?? reason;
    const delta = choice?.delta;
    if (!delta) continue;
    if (delta.content) {
      acc.content += delta.content;
      onText(delta.content);
    }
    for (const part of delta.tool_calls ?? []) {
      // Gemini sends no index. A part then belongs to the last call, unless it names another.
      const last = calls.length - 1;
      const goesOn = part.id ? part.id === calls[last]?.id : !part.function?.name;
      const index = part.index ?? (last >= 0 && goesOn ? last : calls.length);
      if (!calls[index]) {
        calls[index] = {
          id: part.id ?? `call_${index}`,
          type: "function",
          function: { name: "", arguments: "" },
        };
      }
      const slot = calls[index]!;
      if (part.id) slot.id = part.id;
      if (part.function?.name) slot.function.name += part.function.name;
      if (part.function?.arguments) slot.function.arguments += part.function.arguments;
      if (part.extra_content) slot.extra_content = part.extra_content;
    }
  }
  const toolCalls = calls.filter(Boolean);
  if (toolCalls.length > 0) acc.tool_calls = toolCalls;
  // Some self-hosted servers never say that a reply is over. Theirs counts when it is whole.
  const whole =
    !torn &&
    (toolCalls.length > 0
      ? toolCalls.every((call) => callArgs(call.function.arguments))
      : acc.content !== "");
  if (!ended && !reason && (from.marksEnd || !whole)) throw replyLost(from);
  return settle(acc, reason, from);
}
