/**
 * Reading an OpenAI-compatible streamed chat completion: the `data:` lines of
 * a server-sent event stream, and the text and tool calls they add up to.
 * Shared by the server's model clients and the browser's, for a local model.
 */
import type { ChatMessage, Completion } from "./complete.server";
import { callArgs } from "./parallel.ts";
import {
  errorInReply,
  ProviderFailure,
  ProviderRefusal,
  replyLost,
  type Replier,
} from "./provider-failure.ts";
import { openAiUsage, type TokenUsage } from "./usage.ts";

/** People's own servers that would not say what a stream used, by address. */
const silent = new Set<string>();

/**
 * Asks for a stream that says at its end what it used. Someone's own server may refuse a
 * request with a field that it does not know: it is then asked without it, from then on too.
 */
export async function openStream(
  ask: (field: Record<string, unknown>) => Promise<Response>,
  /** The address, if it is someone's own server. */
  own?: string,
): Promise<Response> {
  if (own && silent.has(own)) return ask({});
  try {
    return await ask({ stream_options: { include_usage: true } });
  } catch (error) {
    const strict = error instanceof ProviderRefusal && [400, 422].includes(error.status);
    if (!own || !strict) throw error;
    // Refused again: then the field was not the reason.
    const res = await ask({}).catch(() => {
      throw error;
    });
    silent.add(own);
    return res;
  }
}

/** Holds fragmented lines as bytes and decodes them only when a chunk ends a line. */
class SseBytes {
  private buffer = new Uint8Array(0);
  private length = 0;
  remainder = "";

  append(value: Uint8Array): void {
    if (value.byteLength === 0) return;
    const needed = this.length + value.byteLength;
    if (needed > this.buffer.byteLength) {
      const next = new Uint8Array(Math.max(1_024, this.buffer.byteLength * 2, needed));
      next.set(this.buffer.subarray(0, this.length));
      this.buffer = next;
    }
    this.buffer.set(value, this.length);
    this.length = needed;
  }

  decode(decoder: TextDecoder, value: Uint8Array): string {
    if (this.length === 0) {
      const piece = decoder.decode(value, { stream: true });
      return this.remainder ? this.remainder + piece : piece;
    }
    const joined = decoder.decode(this.buffer.subarray(0, this.length), { stream: true });
    this.length = 0;
    if (this.buffer.byteLength > 65_536) this.buffer = new Uint8Array(0);
    return this.remainder + joined + decoder.decode(value, { stream: true });
  }

  finish(decoder: TextDecoder): string {
    return this.length === 0
      ? this.remainder
      : this.remainder + decoder.decode(this.buffer.subarray(0, this.length), { stream: true });
  }
}

class SseLine {
  static data(line: string): string {
    const trimmed = line.trim();
    return trimmed.startsWith("data:") ? trimmed.slice(5).trim() : "";
  }
}

/** Every `data:` line, OpenAI's closing `[DONE]` too. */
export async function* iterateSseData(res: Response): AsyncGenerator<string> {
  const reader = res.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  const pending = new SseBytes();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      // A newline byte cannot occur inside a multi-byte UTF-8 character.
      if (!value.includes(10)) {
        pending.append(value);
        continue;
      }
      const lines = pending.decode(decoder, value).split("\n");
      pending.remainder = lines.pop() ?? "";
      for (const line of lines) {
        const data = SseLine.data(line);
        if (data) yield data;
      }
    }
  } finally {
    // Hang up when the caller stops reading early. After the end this does nothing.
    reader.cancel().catch(() => undefined);
  }
  const tail = SseLine.data(pending.finish(decoder));
  if (tail) yield tail;
}

type ToolCall = NonNullable<ChatMessage["tool_calls"]>[number];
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
  onUsage?: (usage: TokenUsage) => void,
): Promise<Completion> {
  const acc: Completion = { content: "" };
  const calls: ToolCall[] = [];
  /** By the number a server gives them. It may send any number, so none is a place in a list. */
  const numbered = new Map<number, ToolCall>();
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
      usage?: unknown;
      model?: unknown;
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
    // Most say it once, in the last chunk. Where every chunk does, each counts the whole reply so far.
    const usage = openAiUsage(json, from.openRouter);
    if (usage) {
      acc.usage = usage;
      onUsage?.(usage);
    }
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
      const last = calls.at(-1);
      const goesOn = part.id ? part.id === last?.id : !part.function?.name;
      const number = typeof part.index === "number" ? part.index : null;
      let slot = number === null ? (goesOn ? last : undefined) : numbered.get(number);
      if (!slot) {
        slot = {
          id: `call_${calls.length}`,
          type: "function",
          function: { name: "", arguments: "" },
        };
        calls.push(slot);
        if (number !== null) numbered.set(number, slot);
      }
      if (part.id) slot.id = part.id;
      if (part.function?.name) slot.function.name += part.function.name;
      if (part.function?.arguments) slot.function.arguments += part.function.arguments;
      if (part.extra_content) slot.extra_content = part.extra_content;
    }
  }
  if (calls.length > 0) acc.tool_calls = calls;
  // Some self-hosted servers never say that a reply is over. Theirs counts when it is whole.
  const whole =
    !torn &&
    (calls.length > 0
      ? calls.every((call) => callArgs(call.function.arguments))
      : acc.content !== "");
  if (!ended && !reason && (from.marksEnd || !whole)) throw replyLost(from);
  return settle(acc, reason, from);
}
