import type { AgentInput, AgentResult } from "@/lib/agent/types";
import type { AgentStreamEvent } from "@/lib/agent/events";
import { readCapped } from "../security/read-capped.ts";
import { redactSecrets } from "../security/redact.ts";
import { collectSessionUpdates, parseJsonRpc, type JsonRpcMessage } from "./protocol.ts";
import { followRun, legacyEdits, pathRefusal, type AcpMapped, type AcpProject } from "./map.ts";
import { parseUnifiedDiff } from "./patch.ts";
import { acpFetch } from "./endpoint.server.ts";

type RpcOk = { ok: true; body: unknown };
type RpcFail = { ok: false; status: number; error: string };
type Agent = { endpoint: string; token: string | null; name: string };

/** Room for a whole project written back, and its progress. */
const MAX_REPLY_BYTES = 8_000_000;
/** How long a stopped run waits for the agent to take the news. */
const CANCEL_MS = 3000;
const METHOD_NOT_FOUND = -32601;
const CANNOT_ANSWER = "Aperture cannot give";

/** `onMessage` gets each message of a good reply as it arrives, or the whole reply if it is one. */
async function post(
  agent: Agent,
  payload: unknown,
  signal?: AbortSignal,
  onMessage?: (message: unknown) => void,
): Promise<RpcOk | RpcFail> {
  let opened: Awaited<ReturnType<typeof acpFetch>>;
  try {
    opened = await acpFetch(agent.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, application/x-ndjson, text/event-stream",
        ...(agent.token ? { Authorization: `Bearer ${agent.token}` } : {}),
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    // "fetch failed" says nothing; the cause says "connect ECONNREFUSED".
    const cause = err instanceof Error && err.cause instanceof Error ? err.cause : err;
    const why = cause instanceof Error ? cause.message : "";
    return { ok: false, status: 0, error: `could not be reached. ${why}`.trim() };
  }
  const { response: res, close } = opened;
  try {
    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        status: res.status,
        error: "redirected the request, which is not allowed.",
      };
    }
    const contentType = res.headers.get("content-type") ?? "";
    const streamed =
      res.ok && (contentType.includes("text/event-stream") || contentType.includes("ndjson"));
    const messages: unknown[] = [];
    const lines = byLine((line) => {
      const data = line.startsWith("data:") ? line.slice(5).trim() : line;
      const message = data ? tryJson(data) : undefined;
      if (message === undefined) return;
      messages.push(message);
      onMessage?.(message);
    });
    let raw: string | null;
    try {
      raw = await readCapped(res, MAX_REPLY_BYTES, streamed ? lines.add : undefined);
    } catch {
      return { ok: false, status: 0, error: "hung up before its reply was complete." };
    }
    if (raw === null) {
      return { ok: false, status: 0, error: "sent a reply over 8 MB, which was not read." };
    }
    if (!res.ok) {
      const why = rpcError(tryJson(raw)) ?? (contentType.includes("html") ? "" : clip(raw));
      return {
        ok: false,
        status: res.status,
        error: `refused the run (${res.status})${why ? `: ${why}` : "."}`,
      };
    }
    if (contentType.includes("text/html")) {
      return { ok: false, status: 0, error: "answered with a web page. Check the address." };
    }
    if (streamed) {
      lines.end();
      return { ok: true, body: messages };
    }
    const body = tryJson(raw) ?? { text: raw };
    onMessage?.(body);
    return { ok: true, body };
  } finally {
    // Closing waits for the body to end, and an unread one may never.
    await res.body?.cancel().catch(() => undefined);
    await close();
  }
}

/** Whole, trimmed lines out of parts that may end anywhere. */
function byLine(take: (line: string) => void) {
  let held: string[] = [];
  const flush = () => {
    take(held.join("").trim());
    held = [];
  };
  return {
    add(part: string) {
      const [first = "", ...rest] = part.split("\n");
      held.push(first);
      for (const line of rest) {
        flush();
        held.push(line);
      }
    },
    end: flush,
  };
}

function tryJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

/** The agent's own words for an error: one short line, without secrets. */
function clip(text: string): string {
  return redactSecrets(text.replace(/\s+/g, " ").trim()).slice(0, 240);
}

/** The reply to a request, which a stream carries after its notifications. */
function rpcReply(
  body: unknown,
): { result?: unknown; error?: { code: number; message: string } } | null {
  for (const item of Array.isArray(body) ? [...body].reverse() : [body]) {
    const message = parseJsonRpc(item);
    if (message && !("method" in message)) return message;
  }
  return null;
}

function rpcError(body: unknown): string | null {
  const rec = asRecord(body);
  const error = rpcReply(body)?.error?.message ?? asRecord(rec?.error)?.message ?? rec?.error;
  return typeof error === "string" && error ? clip(error) : null;
}

function rpcCall(method: string, params: unknown, id: number) {
  return { jsonrpc: "2.0" as const, id, method, params };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * One run by an agent on someone else's server. `initialize` tells the two
 * protocols apart: an agent that answers it in JSON-RPC gets the prompt once, in
 * that protocol, whatever comes of it. Asking again in the other one would run,
 * and bill, the same task twice.
 * `revoked` aborts when the account is gone: nothing more is sent with its token.
 */
export async function runRemoteAcp(
  endpoint: string,
  token: string | null,
  name: string,
  input: AgentInput,
  emit: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
  revoked?: AbortSignal,
): Promise<AgentResult> {
  const agent = { endpoint, token, name };
  const project = {
    files: Object.fromEntries(input.files.map((f) => [f.path, f.content])),
    leftOut: input.leftOut,
  };
  let asked = false;
  const failed = (error: string): AgentResult => {
    const late = signal?.aborted && (signal.reason as Error | undefined)?.name === "TimeoutError";
    if (late) {
      const why = asked ? ` It was waiting for an answer, which ${CANNOT_ANSWER}.` : "";
      return { ok: false, error: `${name} did not finish in the time a run may take.${why}` };
    }
    return { ok: false, error: signal?.aborted ? "Stopped." : `${name} ${error}` };
  };

  const run = followRun(project, emit);
  const onMessage = (message: unknown) => {
    const rpc = parseJsonRpc(message);
    // A request of the agent's own, such as for permission, holds it up until it is answered.
    asked = Boolean(rpc && "method" in rpc && "id" in rpc && rpc.id !== undefined);
    if (asked)
      emit({ type: "status", text: `${name} is waiting for an answer, which ${CANNOT_ANSWER}.` });
    for (const update of collectSessionUpdates(message)) run.add(update);
  };

  emit({ type: "status", text: `ACP initialize · ${name}` });
  const init = await post(
    agent,
    rpcCall(
      "initialize",
      {
        protocolVersion: 1,
        clientInfo: { name: "Aperture", version: "1.0" },
        // Files go with the prompt: over one request there is no way to answer the agent's own.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
      },
      1,
    ),
    signal,
  );
  if (!init.ok && [0, 401, 403].includes(init.status)) return failed(init.error);
  const hello = init.ok ? rpcReply(init.body) : null;
  if (!hello) {
    emit({ type: "status", text: `${name} · aperture.acp.v1` });
    const res = await post(
      agent,
      {
        protocol: "aperture.acp.v1",
        instruction: input.instruction,
        mode: input.mode,
        files: input.files,
        activePath: input.activePath ?? null,
      },
      signal,
      onMessage,
    );
    if (!res.ok) return failed(res.error);
    const mapped = withPlainReply(run.end(), res.body, project);
    const error = rpcError(res.body);
    if (error && !hasWork(mapped)) return failed(`stopped with an error: ${error}`);
    return finish(name, mapped, emit);
  }
  if (hello.error) return failed(`refused to start: ${clip(hello.error.message)}`);

  const neu = await post(agent, rpcCall("session/new", { cwd: "/", mcpServers: [] }, 2), signal);
  if (!neu.ok && neu.status === 0) return failed(neu.error);
  const session = neu.ok ? rpcReply(neu.body) : null;
  if (session?.error && session.error.code !== METHOD_NOT_FOUND)
    return failed(`refused to start: ${clip(session.error.message)}`);
  // A bridge that keeps no sessions may answer anything here.
  const given = (asRecord(session?.result) ?? asRecord(neu.ok ? neu.body : null))?.sessionId;
  const sessionId = typeof given === "string" ? given : "aperture";

  emit({ type: "status", text: "session/prompt…" });
  const prompt = await post(
    agent,
    rpcCall(
      "session/prompt",
      {
        sessionId,
        prompt: [{ type: "text", text: input.instruction }],
        files: input.files,
        mode: input.mode,
        activePath: input.activePath ?? null,
      },
      3,
    ),
    signal,
    onMessage,
  );
  if (signal?.aborted && !revoked?.aborted) {
    // Hanging up may not stop an agent behind a bridge. The protocol's own word for it does.
    await post(
      agent,
      { jsonrpc: "2.0", method: "session/cancel", params: { sessionId } },
      AbortSignal.timeout(CANCEL_MS),
    );
  }
  if (!prompt.ok) return failed(prompt.error);
  const reply = rpcReply(prompt.body);
  if (reply?.error) return failed(`stopped with an error: ${clip(reply.error.message)}`);
  const early = EARLY_STOPS[String(asRecord(reply?.result)?.stopReason)];
  const mapped = withPlainReply(run.end(), prompt.body, project);
  if (early && !hasWork(mapped)) return failed(`${early}.`);
  return finish(name, mapped, emit, early && `${name} ${early}, so this may be incomplete.`);
}

/** Every reason but `end_turn` means the agent did not get to the end. */
const EARLY_STOPS: Record<string, string | undefined> = {
  max_tokens: "ran out of tokens",
  max_turn_requests: "reached its limit of steps",
  refusal: "declined to go on",
  cancelled: "cancelled the run",
};

function hasWork(mapped: AcpMapped): boolean {
  return Boolean(
    mapped.text.trim() ||
    mapped.edits.length ||
    mapped.refused.length ||
    mapped.plan.length ||
    mapped.traces.length,
  );
}

function finish(
  name: string,
  mapped: AcpMapped,
  emit: (event: AgentStreamEvent) => void,
  note?: string,
): AgentResult {
  const { edits, plan, traces } = mapped;
  const said = mapped.text.trim() || (note ? "" : `${name} finished.`);
  const text = [said, note, mapped.refused.join("\n")].filter(Boolean).join("\n\n");
  if (edits.length > 0) emit({ type: "edits", edits });
  emit({ type: "done", text, traces, edits, plan });
  return { ok: true, text, traces, edits, plan };
}

/** Adds what a plain `{ text, edits, diff }` reply holds and the run's own updates did not. */
function withPlainReply(mapped: AcpMapped, body: unknown, project: AcpProject): AcpMapped {
  const rec = asRecord(body);
  if (typeof rec?.text === "string" && !mapped.text) mapped.text = rec.text;
  if (mapped.edits.length || mapped.refused.length) return mapped;
  if (Array.isArray(rec?.edits)) {
    Object.assign(mapped, legacyEdits(rec.edits, project));
  } else if (typeof rec?.diff === "string" && rec.diff.trim()) {
    const parsed = parseUnifiedDiff(rec.diff, project.files);
    if ("error" in parsed) {
      mapped.refused = [`Not staged: ${parsed.error}`];
    } else {
      const refusals = parsed.map((edit) => pathRefusal(edit.path, project.leftOut));
      mapped.edits = parsed.filter((_, i) => !refusals[i]);
      mapped.refused = refusals.filter((refusal) => refusal !== null);
    }
  }
  return mapped;
}

export function decodeRpcLine(line: string): JsonRpcMessage | null {
  try {
    return parseJsonRpc(JSON.parse(line) as unknown);
  } catch {
    return null;
  }
}
