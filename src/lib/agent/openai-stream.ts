/**
 * Reading an OpenAI-compatible streamed chat completion: the `data:` lines of
 * a server-sent event stream, and the text and tool calls they add up to.
 * Shared by the server's model clients and the browser's, for a local model.
 */
import type { ChatMessage, Completion } from "./complete.server";

export async function* iterateSseData(res: Response): AsyncGenerator<string> {
  const reader = res.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const piece = decoder.decode(value, { stream: true });
    buffer += piece;
    // A line can come in many pieces: they are looked at once it has ended.
    if (!piece.includes("\n")) continue;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const data = trimmed.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      yield data;
    }
  }
  const tail = buffer.trim();
  if (tail.startsWith("data:")) {
    const data = tail.slice(5).trim();
    if (data && data !== "[DONE]") yield data;
  }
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

/** The text (passed on as it arrives) and tool calls of one streamed completion. */
export async function readOpenAiStream(
  res: Response,
  onText: (delta: string) => void,
): Promise<Completion> {
  const acc: Completion = { content: "" };
  const calls: ToolCall[] = [];
  /** By the number a server gives them. It may send any number, so none is a place in a list. */
  const numbered = new Map<number, ToolCall>();
  for await (const payload of iterateSseData(res)) {
    let json: { choices?: Array<{ delta?: Delta }> };
    try {
      json = JSON.parse(payload) as typeof json;
    } catch {
      continue;
    }
    const delta = json.choices?.[0]?.delta;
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
  return acc;
}
