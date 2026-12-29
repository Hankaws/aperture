import {
  errorInReply,
  ProviderFailure,
  ProviderRefusal,
  replyLost,
  type Replier,
} from "./provider-failure";
import { AGENT_TOOLS, type AgentToolDef } from "./tools";
import { cachedText, replyLimit } from "./cost";
import { providerLabel, type ProviderId } from "@/lib/billing/plans";
import { replayCompletion, replayInline, streamPieces } from "./replay";
import { iterateSseData, openStream, readOpenAiStream, settle } from "./openai-stream";
import { anthropicUsage, openAiUsage, type TokenUsage } from "./usage";
import {
  NO_IMAGES_ERROR,
  anthropicContent,
  seesImages,
  toOpenAiMessages,
  type AgentImage,
} from "./images";
import { callArgs } from "./parallel";
import { claudeReply, type ClaudeBlock } from "./claude-blocks";
import { providerSaid } from "./provider-error";
import { isOpenRouter } from "./custom-endpoint";
import { isRecord } from "@/lib/guards";

export type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
    /** Google's signature on a call its model made, which it wants back with the call. */
    extra_content?: unknown;
  }>;
  /** On a reply of Claude's: all of its parts, because it wants its thoughts back (`claude-blocks.ts`). */
  blocks?: ClaudeBlock[];
  /** Stable prefix. The provider bills these bytes once across the steps of a turn. */
  cache?: boolean;
  /** On the user's message: images they attached to this turn (`images.ts`). */
  images?: AgentImage[];
  /**
   * What of this message Enterprise spec-only mode may send (`security/privacy-mode.server.ts`).
   * `true`: all of its text, because the person typed it, Aperture's own code holds it, or the model
   * wrote it in this very turn. A string: that text in place of the whole. Absent: nothing of it.
   */
  spec?: true | string;
};

export type Completion = {
  content: string;
  tool_calls?: ChatMessage["tool_calls"];
  /** Goes back with the reply, on its message in the conversation. */
  blocks?: ClaudeBlock[];
  /** Tokens the provider billed for this call, when it said. */
  usage?: TokenUsage;
  /** The reply reached the provider's length limit, so its end is missing. */
  cut?: boolean;
  /** Something the person must be told with this reply (`second-model.ts`). */
  note?: string;
};

/** A real provider, the replay model, or an OpenAI-compatible custom endpoint. */
export type EngineId = ProviderId | "replay" | "custom";

export type CompletionCfg = {
  provider: EngineId;
  apiKey: string;
  base?: string;
  model?: string;
  /** Hears what a call has used as soon as the provider says it, also when no reply comes of it. */
  onUsage?: (usage: TokenUsage) => void;
};

/** The five providers end every stream with a mark. A self-hosted server may not. */
const replier = ({ provider, apiKey, base }: CompletionCfg): Replier =>
  provider === "custom" || provider === "replay"
    ? { who: "the endpoint", marksEnd: false, key: apiKey, openRouter: isOpenRouter(base) }
    : { who: providerLabel(provider), marksEnd: true, key: apiKey };

function endpointOf(cfg: CompletionCfg): { base: string; model: string } {
  if (cfg.provider === "custom") {
    if (!cfg.base || !cfg.model)
      throw new ProviderFailure("request", "Custom endpoint is not configured.");
    return { base: cfg.base, model: cfg.model };
  }
  if (cfg.provider === "replay") throw new Error("Replay has no endpoint.");
  return { base: openaiCompatBase(cfg.provider), model: modelOf(cfg.provider) };
}

/**
 * A provider's refusal, with what it said: "gemini refused the request (404):
 * models/x is not found" says which setting to change, where a bare status
 * does not. The key never appears, even if a provider echoes it.
 */
async function refused(name: string, res: Response, apiKey: string): Promise<Error> {
  let said = "";
  let parsed: unknown = null;
  try {
    const text = await res.text();
    try {
      parsed = JSON.parse(text);
    } catch {
      // Not JSON: the text itself is what it said.
    }
    said = (providerSaid(parsed) || (parsed === null ? text : "")).replace(/\s+/g, " ").trim();
    if (apiKey) said = said.split(apiKey).join("[key]");
  } catch {
    // An unreadable body: the status is all there is.
  }
  const detail = said ? `: ${said.length > 240 ? `${said.slice(0, 239)}…` : said}` : ".";
  // The status stays on the error, so a caller can tell "busy, try again" from "wrong".
  return new ProviderRefusal(`${name} refused the request (${res.status})${detail}`, res, parsed);
}

/**
 * One request and its reply. A lost connection does not say what became of the request,
 * so that is settled here: whether it was ever sent decides whether it may be sent again.
 */
async function send<T>(
  cfg: CompletionCfg,
  signal: AbortSignal | undefined,
  request: () => Promise<T>,
): Promise<T> {
  try {
    return await request();
  } catch (error) {
    // Stopped by the person or by the clock, or already known for what it is.
    if (signal?.aborted || error instanceof ProviderFailure) throw error;
    const lost =
      error instanceof TypeError && ["fetch failed", "terminated"].includes(error.message);
    if (!lost) throw error;
    const { badCertificate, neverSent } = await import("@/lib/security/pinned-fetch.server");
    const from = replier(cfg);
    const kind = badCertificate(error) ? "untrusted" : neverSent(error) ? "unreachable" : null;
    // The connection's own error is the cause, as fetch has it.
    throw kind
      ? new ProviderFailure(kind, `Could not reach ${from.who}.`, error.cause)
      : replyLost(from, error.cause);
  }
}

/**
 * A provider's reply, read as JSON: an object with a list under `part`. An answer that
 * is something else (a parked address saying "OK", an HTML error page) says what it
 * was, not "Unexpected token".
 */
async function replyJson(cfg: CompletionCfg, part: string, res: Response): Promise<unknown> {
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // Said below.
  }
  if (isRecord(body)) {
    // OpenRouter answers 200 and then says that the model behind it failed.
    if (body.error) throw errorInReply(replier(cfg), body, true);
    if (Array.isArray(body[part])) return body;
  }
  const said = (cfg.apiKey ? text.replaceAll(cfg.apiKey, "[key]") : text)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  throw new ProviderFailure(
    "broken",
    `${cfg.provider === "custom" ? "The endpoint" : cfg.provider} answered with something that is not a model's reply${said ? `: "${said}"` : ""}. Check the address and the model name.`,
  );
}

async function postChat(
  cfg: CompletionCfg,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Response> {
  const { base, model } = endpointOf(cfg);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  const init: RequestInit = {
    method: "POST",
    headers,
    body: JSON.stringify({ ...body, model }),
    signal,
  };
  // A custom endpoint is a URL the user typed: connect only to the addresses it
  // was checked against. Its body streams on, so the connection closes when it ends.
  const pinned =
    cfg.provider === "custom"
      ? await (
          await import("./custom-endpoint.server")
        ).customEndpointFetch(base, "/chat/completions", init)
      : null;
  // A redirect could send the request (and the key) to an address the check refused.
  const res =
    pinned?.response ?? (await fetch(`${base}/chat/completions`, { ...init, redirect: "manual" }));
  if (!res.ok) {
    const error = await refused(
      cfg.provider === "custom" ? "Endpoint" : cfg.provider,
      res,
      cfg.apiKey,
    );
    // A custom endpoint that turns the key away says what to do about it, in Settings.
    if (cfg.provider === "custom") {
      const { endpointKeyHint, endpointModelHint } = await import("./custom-endpoint");
      const hint = `${endpointKeyHint(res.status, Boolean(cfg.apiKey), cfg.base)}${endpointModelHint(res.status, cfg.base, cfg.model)}`;
      // The endpoint's words, then ours: a full stop between them.
      if (hint)
        error.message = `${/[.!?…]$/.test(error.message) ? error.message : `${error.message}.`}${hint}`;
    }
    await pinned?.close();
    throw error;
  }
  return res;
}

/** Pause between streamed pieces, so a replay reads like a model typing. 0 in tests. */
function replayDelayMs(): number {
  const raw = Number(process.env.APERTURE_REPLAY_DELAY_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 12;
}

/**
 * A provider retires a name on a day it announces, and every run on it fails from
 * then on. Tab's names are in `tab.server.ts`. Where they say so:
 * developers.openai.com/api/docs/deprecations, api-docs.deepseek.com/quick_start/pricing.
 * A new name needs its price in `prices.ts`.
 */
export function modelOf(provider: ProviderId) {
  if (provider === "openai") return "gpt-6-sol";
  if (provider === "anthropic") return ANTHROPIC_MODEL;
  if (provider === "gemini") return "gemini-3.8-flash";
  if (provider === "deepseek") return "deepseek-flash";
  return "grok-4.5";
}

/** What an OpenAI-style request asks for besides the model, the messages and the tools. */
function settingsOf(provider: EngineId): Record<string, unknown> {
  const limit = replyLimit(provider);
  // GPT-6 takes tools and a temperature on this API only without reasoning, and
  // refuses `max_tokens`.
  if (provider === "openai")
    return { reasoning_effort: "none", temperature: 0.2, max_completion_tokens: limit };
  // DeepSeek's model thinks first unless told not to, and then refuses the next
  // step of a run that does not send its thoughts back.
  if (provider === "deepseek")
    return { thinking: { type: "disabled" }, temperature: 0.2, max_tokens: limit };
  // Gemini's thinking cannot be turned off and counts toward the limit, as Claude's does.
  // It ignores a temperature, and Google says that later models will refuse one.
  if (provider === "gemini") return { max_tokens: limit };
  return { temperature: 0.2, max_tokens: limit };
}

export function openaiCompatBase(provider: ProviderId) {
  if (provider === "openai") return "https://api.openai.com/v1";
  if (provider === "gemini") return "https://generativelanguage.googleapis.com/v1beta/openai";
  if (provider === "deepseek") return "https://api.deepseek.com/v1";
  return "https://api.x.ai/v1";
}

/**
 * Claude Opus 5.5. Its thinking is always on and counts toward `max_tokens`,
 * so the limits leave room for it; effort is set rather than left to the
 * model's default. A request the model declines is retried on the model
 * Anthropic picks for that kind of decline (`fallbacks: "default"`).
 */
const ANTHROPIC_MODEL = "claude-opus-5-5";
const ANTHROPIC_HEADERS = (apiKey: string) => ({
  "Content-Type": "application/json",
  "x-api-key": apiKey,
  "anthropic-version": "2023-06-01",
  "anthropic-beta": "server-side-fallback-2026-07-01",
});

/** A request every model declined: say so, rather than answer with nothing. */
function anthropicRefusal(details: { category?: string | null } | null | undefined): Error {
  const why = details?.category ? ` (${details.category})` : "";
  return new ProviderFailure(
    "declined",
    `Claude declined this request${why}. Rephrase the task, or pick another model.`,
  );
}

function asAnthropicTools(tools: AgentToolDef[]) {
  return tools.map((t) => ({
    name: t.function.name,
    description: t.function.description,
    input_schema: t.function.parameters,
  }));
}

/** A model that reads text only is not sent a turn with images: it would refuse it, or answer blind. */
function refuseImages(cfg: CompletionCfg, messages: ChatMessage[]) {
  if (!seesImages(cfg.provider) && messages.some((m) => m.images?.length))
    throw new ProviderFailure("request", NO_IMAGES_ERROR);
}

/**
 * Call ids that both OpenAI (at most 40 characters) and Anthropic (letters, digits, _ and -)
 * take back, for a conversation that another provider's model began. A server may also
 * use an id twice. Each result follows its call to the new name.
 */
function plainIds(messages: ChatMessage[]): ChatMessage[] {
  const used = new Set<string>();
  let open: Array<{ was: string; id: string }> = [];
  return messages.map((message) => {
    if (message.tool_calls?.length) {
      open = message.tool_calls.map(({ id: was }) => {
        const id = /^[\w-]{1,40}$/.test(was) && !used.has(was) ? was : `call_${used.size}_renamed`;
        used.add(id);
        return { was, id };
      });
      const tool_calls = message.tool_calls.map((call, i) => ({ ...call, id: open[i]!.id }));
      return { ...message, tool_calls };
    }
    // Results come in the order of their calls, which tells two with the same id apart.
    const at = open.findIndex((call) => call.was === message.tool_call_id);
    return at < 0 ? message : { ...message, tool_call_id: open.splice(at, 1)[0]!.id };
  });
}

/** Google's own stand-in for the signature of a call that another provider's model made. */
const NO_SIGNATURE = { google: { thought_signature: "skip_thought_signature_validator" } };

/**
 * The conversation as an OpenAI-compatible provider takes it. Gemini refuses one whose
 * steps lack the signature their first call came with. A custom endpoint gets back what
 * it sent; the others do not know that field.
 */
function wireMessages(provider: EngineId, messages: ChatMessage[]) {
  const signed = (extra: unknown, i: number) =>
    provider === "gemini"
      ? (extra ?? (i === 0 ? NO_SIGNATURE : undefined))
      : provider === "custom"
        ? extra
        : undefined;
  const wire = (provider === "openai" ? plainIds(messages) : messages).map((message) => {
    if (!message.tool_calls) return message;
    const tool_calls = message.tool_calls.map(({ extra_content, ...call }, i) => {
      const signature = signed(extra_content, i);
      return signature ? { ...call, extra_content: signature } : call;
    });
    return { ...message, tool_calls };
  });
  return toOpenAiMessages(wire);
}

export async function complete(
  cfg: CompletionCfg,
  messages: ChatMessage[],
  useTools: boolean,
  signal?: AbortSignal,
  tools: AgentToolDef[] = AGENT_TOOLS,
): Promise<Completion> {
  if (cfg.provider === "replay") {
    if (!useTools) return { content: replayInline(messages) };
    return replayCompletion(
      messages,
      tools.map((t) => t.function.name),
    );
  }
  const outbound = await privacyOutbound(messages);
  return send(cfg, signal, () =>
    cfg.provider === "anthropic"
      ? completeAnthropic(cfg, outbound, useTools, signal, tools)
      : completeOpenAi(cfg, outbound, useTools, signal, tools),
  );
}

/**
 * Enterprise spec-only mode: the last point before a request leaves for an
 * external provider. Company files, snippets, diffs, tool results and pictures
 * are withheld here, whichever part of Aperture built the conversation.
 */
async function privacyOutbound(messages: ChatMessage[]): Promise<ChatMessage[]> {
  const { PrivacyScope, EnterpriseBoundary } = await import("@/lib/security/privacy-mode.server");
  return EnterpriseBoundary.outbound(messages, PrivacyScope.current());
}

async function completeOpenAi(
  cfg: CompletionCfg,
  messages: ChatMessage[],
  useTools: boolean,
  signal: AbortSignal | undefined,
  tools: AgentToolDef[],
): Promise<Completion> {
  refuseImages(cfg, messages);
  const body: Record<string, unknown> = {
    messages: wireMessages(cfg.provider, messages),
    ...settingsOf(cfg.provider),
  };
  if (useTools) {
    body.tools = tools;
    body.tool_choice = "auto";
  }
  const res = await postChat(cfg, body, signal);
  const data = (await replyJson(cfg, "choices", res)) as {
    choices: Array<{ message?: ChatMessage; finish_reason?: string | null }>;
    usage?: unknown;
    model?: unknown;
  };
  const from = replier(cfg);
  const usage = openAiUsage(data, from.openRouter);
  // Before the reply is judged: one that a filter stopped was paid for too.
  if (usage) cfg.onUsage?.(usage);
  const choice = data.choices[0];
  return settle(
    {
      content: choice?.message?.content ?? "",
      tool_calls: choice?.message?.tool_calls,
      usage,
    },
    choice?.finish_reason,
    from,
  );
}

export async function completeStreaming(
  cfg: CompletionCfg,
  messages: ChatMessage[],
  useTools: boolean,
  onText: (delta: string) => void,
  signal?: AbortSignal,
  tools: AgentToolDef[] = AGENT_TOOLS,
): Promise<Completion> {
  if (cfg.provider === "replay") {
    const completion = replayCompletion(
      messages,
      useTools ? tools.map((t) => t.function.name) : [],
    );
    const delay = replayDelayMs();
    for (const piece of streamPieces(completion.content)) {
      if (signal?.aborted) throw new Error("This operation was aborted");
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      onText(piece);
    }
    return completion;
  }
  const outbound = await privacyOutbound(messages);
  return send(cfg, signal, () =>
    cfg.provider === "anthropic"
      ? streamAnthropic(cfg, outbound, useTools, onText, signal, tools)
      : streamOpenAi(cfg, outbound, useTools, onText, signal, tools),
  );
}

async function streamOpenAi(
  cfg: CompletionCfg,
  messages: ChatMessage[],
  useTools: boolean,
  onText: (delta: string) => void,
  signal: AbortSignal | undefined,
  tools: AgentToolDef[],
): Promise<Completion> {
  refuseImages(cfg, messages);
  const body: Record<string, unknown> = {
    messages: wireMessages(cfg.provider, messages),
    ...settingsOf(cfg.provider),
    stream: true,
  };
  if (useTools) {
    body.tools = tools;
    body.tool_choice = "auto";
  }
  const res = await openStream(
    (field) => postChat(cfg, { ...body, ...field }, signal),
    cfg.provider === "custom" ? cfg.base : undefined,
  );
  return readOpenAiStream(res, onText, replier(cfg), cfg.onUsage);
}

/**
 * Asks Claude. Its thoughts go back to it with the rest, each tied to all that came before it.
 * Should Anthropic turn them down, the run goes on without them.
 */
async function askAnthropic(
  cfg: CompletionCfg,
  messages: ChatMessage[],
  useTools: boolean,
  signal: AbortSignal | undefined,
  tools: AgentToolDef[],
  settings: { max_tokens: number; stream?: true },
): Promise<Response> {
  const called = messages.some((m) => m.role === "tool");
  // A chat's last word comes without tools, but Claude has to know those it has called before.
  const offered = useTools || called ? asAnthropicTools(tools) : [];
  const post = () =>
    fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: ANTHROPIC_HEADERS(cfg.apiKey),
      body: JSON.stringify({
        model: ANTHROPIC_MODEL,
        output_config: { effort: "medium" },
        fallbacks: "default",
        ...settings,
        ...toAnthropic(messages),
        ...(offered.length > 0 && { tools: offered }),
        ...(offered.length > 0 && !useTools && { tool_choice: { type: "none" } }),
        // Keeps all of this for the next step, which sends it again: reading it back costs a
        // twentieth. The first step's end is marked by the loop.
        ...(called && { cache_control: { type: "ephemeral" } }),
      }),
      signal,
    });
  const res = await post();
  if (res.ok) return res;
  const withThoughts = messages.filter((m) => m.blocks);
  if (res.status !== 400 || withThoughts.length === 0)
    throw await refused("anthropic", res, cfg.apiKey);
  await res.body?.cancel();
  // Out of the conversation itself, or every later step would be turned down too.
  for (const message of withThoughts) delete message.blocks;
  const plain = await post();
  if (!plain.ok) throw await refused("anthropic", plain, cfg.apiKey);
  console.warn(
    "[agent] Anthropic refused Claude's earlier thoughts. The run goes on without them.",
  );
  return plain;
}

async function completeAnthropic(
  cfg: CompletionCfg,
  messages: ChatMessage[],
  useTools: boolean,
  signal: AbortSignal | undefined,
  tools: AgentToolDef[],
): Promise<Completion> {
  const res = await askAnthropic(cfg, messages, useTools, signal, tools, {
    max_tokens: replyLimit("anthropic"),
  });
  const data = (await replyJson(cfg, "content", res)) as {
    content: ClaudeBlock[];
    usage?: unknown;
    model?: unknown;
    stop_reason?: string;
    stop_details?: { category?: string | null } | null;
  };
  const usage = anthropicUsage(data);
  if (usage) cfg.onUsage?.(usage);
  if (data.stop_reason === "refusal") throw anthropicRefusal(data.stop_details);
  return {
    ...claudeReply(data.content),
    usage,
    ...(data.stop_reason === "max_tokens" && { cut: true }),
  };
}

async function streamAnthropic(
  cfg: CompletionCfg,
  messages: ChatMessage[],
  useTools: boolean,
  onText: (delta: string) => void,
  signal: AbortSignal | undefined,
  tools: AgentToolDef[],
): Promise<Completion> {
  const res = await askAnthropic(cfg, messages, useTools, signal, tools, {
    max_tokens: replyLimit("anthropic", true),
    stream: true,
  });
  const from = replier(cfg);
  const blocks: ClaudeBlock[] = [];
  /** The arguments of each call, letter by letter. */
  const written = new Map<ClaudeBlock, string>();
  let begun = false;
  let ended = false;
  let cut = false;
  let model: unknown;
  let usage: TokenUsage | undefined;
  let spent: Record<string, unknown> = {};
  /** The prompt is counted when the reply begins, and the whole call when it ends. */
  const report = (part: unknown) => {
    if (!isRecord(part)) return;
    const said = Object.entries(part).filter(([, value]) => value !== null);
    spent = { ...spent, ...Object.fromEntries(said) };
    usage = anthropicUsage({ usage: spent, model }) ?? usage;
    if (usage) cfg.onUsage?.(usage);
  };
  for await (const payload of iterateSseData(res)) {
    let event: {
      type?: string;
      error?: unknown;
      index?: number;
      message?: { model?: unknown; usage?: unknown };
      usage?: unknown;
      /** `to` is on a "fallback" block: Claude declined, and this model goes on. */
      content_block?: ClaudeBlock & { to?: { model?: unknown } };
      delta?: {
        type?: string;
        text?: string;
        thinking?: string;
        signature?: string;
        partial_json?: string;
        stop_reason?: string;
        stop_details?: { category?: string | null } | null;
      };
    };
    try {
      event = JSON.parse(payload) as typeof event;
    } catch {
      continue;
    }
    const { delta, index = blocks.length } = event;
    if (event.type === "error") throw errorInReply(from, event, begun);
    if (event.type === "message_start") {
      begun = true;
      model = event.message?.model;
      report(event.message?.usage);
    } else if (event.type === "message_delta") {
      report(event.usage);
      if (delta?.stop_reason === "refusal") throw anthropicRefusal(delta.stop_details);
      if (delta?.stop_reason === "max_tokens") cut = true;
    } else if (event.type === "message_stop") {
      ended = true;
    } else if (event.type === "content_block_start" && event.content_block) {
      blocks[index] = event.content_block;
      model = event.content_block.to?.model ?? model;
    } else if (event.type === "content_block_delta" && delta) {
      const block = (blocks[index] ??= { type: "text" });
      if (delta.type === "text_delta" && delta.text) {
        block.text = `${block.text ?? ""}${delta.text}`;
        onText(delta.text);
      } else if (delta.type === "thinking_delta") {
        block.thinking = `${block.thinking ?? ""}${delta.thinking ?? ""}`;
      } else if (delta.type === "signature_delta") {
        block.signature = delta.signature;
      } else if (delta.type === "input_json_delta" && delta.partial_json) {
        written.set(block, (written.get(block) ?? "") + delta.partial_json);
      }
    }
  }
  if (!ended) throw replyLost(from);
  for (const [block, json] of written) block.input = callArgs(json) ?? {};
  return { ...claudeReply(blocks.filter(Boolean), written), usage, ...(cut && { cut }) };
}

function toAnthropic(given: ChatMessage[]) {
  const messages = plainIds(given);
  const systemText = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content ?? "")
    .join("\n");
  const cacheSystem = messages.some((m) => m.role === "system" && m.cache);
  const system = cacheSystem ? cachedText(systemText) : systemText;
  let lastCache = -1;
  messages.forEach((message, index) => {
    if (message.role !== "system" && message.cache) lastCache = index;
  });
  const converted: Array<{ role: string; content: string | ClaudeBlock[] }> = [];
  messages.forEach((m, index) => {
    if (m.role === "system") return;
    const cache = index === lastCache;
    if (m.role === "tool") {
      const result = { type: "tool_result", tool_use_id: m.tool_call_id, content: m.content ?? "" };
      const last = converted.at(-1)?.content;
      // The results of one step share a message. Apart, they teach Claude to make one call at a time.
      if (messages[index - 1]?.role === "tool" && Array.isArray(last)) last.push(result);
      else converted.push({ role: "user", content: [result] });
      return;
    }
    if (m.role === "assistant" && m.blocks) {
      converted.push({ role: "assistant", content: m.blocks });
      return;
    }
    if (m.role === "assistant" && m.tool_calls?.length) {
      converted.push({
        role: "assistant",
        content: [
          ...(m.content?.trim() ? [{ type: "text", text: m.content }] : []),
          ...m.tool_calls.map((c) => ({
            type: "tool_use",
            id: c.id,
            name: c.function.name,
            input: callArgs(c.function.arguments) ?? {},
          })),
        ],
      });
      return;
    }
    // Claude said nothing at all, and Anthropic refuses a message with nothing in it.
    if (m.role === "assistant" && !m.content?.trim()) return;
    if (m.images?.length) {
      const content = anthropicContent(m.content ?? "", m.images) as ClaudeBlock[];
      // The prefix ends at this message: its last block carries the marker.
      if (cache)
        content[content.length - 1] = {
          ...content[content.length - 1],
          cache_control: { type: "ephemeral" },
        };
      converted.push({ role: m.role, content });
      return;
    }
    converted.push({
      role: m.role,
      content: cache ? cachedText(m.content ?? "") : (m.content ?? ""),
    });
  });
  return { system, messages: converted };
}
