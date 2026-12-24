/**
 * Claude thinks before it answers, and again between the steps of a run. Its thoughts come
 * sealed, as blocks among its words and calls. It has them at the next step only if they are
 * sent back as they came, and Anthropic asks for that whenever a tool's result is returned:
 * platform.claude.com/docs/en/build-with-claude/thinking/reference/tool-use.
 */
import type { ChatMessage, Completion } from "./complete.server.ts";
import { MAX_CALLS } from "./parallel.ts";

/** One part of a reply, with whatever fields Anthropic gave it. */
export type ClaudeBlock = { type?: string; [field: string]: unknown };

const isThought = (block: ClaudeBlock) =>
  block.type === "thinking" || block.type === "redacted_thinking";

/**
 * A reply as the loop takes it, and its blocks where those have to go back. `written` has the
 * arguments of streamed calls letter by letter, so that half a call stays half a call.
 */
export function claudeReply(
  content: ClaudeBlock[],
  written?: ReadonlyMap<ClaudeBlock, string>,
): Pick<Completion, "content" | "tool_calls" | "blocks"> {
  // Claude declined partway and another model went on: its thoughts and calls up to there are
  // void. Its words count, and the mark between the two has to stay where it is.
  const handedOver = content.map((block) => block.type).lastIndexOf("fallback");
  const kept = content.filter((block, i) => {
    // Anthropic refuses a text with nothing in it.
    if (block.type === "text") return String(block.text ?? "").trim();
    return block.type === "fallback" || i >= handedOver;
  });
  // A step runs no more calls than this, and Anthropic refuses one without its result.
  const surplus = kept.filter((block) => block.type === "tool_use")[MAX_CALLS];
  const blocks = surplus ? kept.slice(0, kept.indexOf(surplus)) : kept;
  const calls = blocks.filter((block) => block.type === "tool_use");
  // The reply reached its length limit in the middle of a thought: without its seal, it is none.
  const broken = blocks.some((block) => block.type === "thinking" && !block.signature);
  return {
    content: content.map((block) => (block.type === "text" ? (block.text ?? "") : "")).join(""),
    ...(calls.length > 0 && {
      tool_calls: calls.map((block, i) => ({
        id: String(block.id ?? `call_${i}`),
        type: "function" as const,
        function: {
          name: String(block.name ?? ""),
          arguments: written?.get(block) ?? JSON.stringify(block.input ?? {}),
        },
      })),
    }),
    ...(!broken && blocks.some((block) => isThought(block) || block.type === "fallback")
      ? { blocks }
      : {}),
  };
}

/**
 * Leaves out the thoughts that no longer fit. Each is tied to every word before it, and void
 * once one of those is shortened.
 */
export function withFittingThoughts<T extends Pick<ChatMessage, "content" | "blocks">>(
  before: T[],
  after: T[],
): T[] {
  const changed = after.findIndex((message, i) => message.content !== before[i]?.content);
  if (changed < 0) return after;
  return after.map((message, i) =>
    i >= changed && message.blocks ? { ...message, blocks: undefined } : message,
  );
}
