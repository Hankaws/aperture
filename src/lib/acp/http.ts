import type { AgentInput, AgentResult } from "@/lib/agent/types";
import type { AgentStreamEvent } from "@/lib/agent/events";
import type { Ticket } from "./answer.server.ts";
import {
  collectSessionUpdates,
  parseJsonRpc,
  type JsonRpcId,
  type JsonRpcMessage,
} from "./protocol.ts";
import { followRun, legacyEdits, pathRefusal, type AcpMapped, type AcpProject } from "./map.ts";
import { parseUnifiedDiff } from "./patch.ts";
import {
  declineOnce,
  describeCall,
  MAX_TICKET,
  readPermission,
  titleOf,
  type AgentPermission,
} from "./permission.ts";
import {
  asRecord,
  clip,
  CONNECTION_ID,
  exchange,
  overStreams,
  rpcError,
  rpcReply,
  SESSION_ID,
  type Reach,
} from "./wire.ts";

/** How long a stopped run waits for the agent to take the news. */
const CANCEL_MS = 3000;
const METHOD_NOT_FOUND = -32601;

function rpcCall(method: string, params: unknown, id: number) {
  return { jsonrpc: "2.0" as const, id, method, params };
}

/** Someone is there to answer the agent. */
export type Asks = {
  /** When the run ends, answered or not. */
  until: number;
  /** Seals what the answer needs to find its way back to this request. */
  ticket: (request: Pick<Ticket, "headers" | "id" | "optionIds">) => string;
};

/**
 * One run by an agent on someone else's server. `initialize` tells the
 * protocols apart: an agent that answers it in JSON-RPC gets the prompt once, in
 * that protocol, whatever comes of it. Asking again in the other one would run,
 * and bill, the same task twice.
 */
export async function runRemoteAcp(
  { name, ...address }: { endpoint: string; token: string | null; name: string },
  input: AgentInput,
  emit: (event: AgentStreamEvent) => void,
  {
    signal,
    revoked,
    asks,
  }: {
    signal?: AbortSignal;
    /** Aborts when the account is gone: nothing more is sent with its token. */
    revoked?: AbortSignal;
    /** Without it nobody is there, and the agent is told no. */
    asks?: Asks;
  } = {},
): Promise<AgentResult> {
  const reach: Reach = { ...address, headers: {} };
  const project = {
    files: Object.fromEntries(input.files.map((f) => [f.path, f.content])),
    leftOut: input.leftOut,
  };
  const run = followRun(project, emit);
  /** What the agent waits for a person to allow, by the id of its request. */
  const open = new Map<JsonRpcId, { ask: AgentPermission; callId: string }>();
  const notAllowed = new Set<string>();

  const failed = (error: string): AgentResult => {
    const late = signal?.aborted && (signal.reason as Error | undefined)?.name === "TimeoutError";
    const why = late
      ? `${name} did not finish in the time a run may take.`
      : signal?.aborted
        ? "Stopped."
        : `${name} ${error}`;
    return { ok: false, error: [why, ...notAllowed].join(" ") };
  };
  const send = (message: object, by = signal) =>
    exchange(reach, { jsonrpc: "2.0", ...message }, { signal: by });

  function onRequest(id: JsonRpcId, method: string, params: unknown) {
    const request = method === "session/request_permission" ? readPermission(params) : null;
    if (!request) {
      // It was not offered this. Say so at once: an agent waits for every answer.
      const message = `Aperture does not answer this ${method}.`;
      void send({ id, error: { code: METHOD_NOT_FOUND, message } });
      return;
    }
    const call = run.ask(request.call);
    const what = describeCall(call);
    const optionIds = request.options.map((option) => option.id);
    const ticket = asks?.ticket({ headers: reach.headers, id, optionIds }) ?? "";
    if (!asks || !what || ticket.length > MAX_TICKET) {
      const why = asks ? "the request was too long to show" : "nobody was there to answer";
      notAllowed.add(`Not allowed: ${titleOf(call)} (${why}).`);
      run.add({ sessionUpdate: "tool_call_update", toolCallId: call.toolCallId, status: "failed" });
      void send({ id, result: { outcome: declineOnce(request.options) } });
      return;
    }
    const ask: AgentPermission = {
      id: crypto.randomUUID(),
      agent: name,
      kind: String(call.kind),
      what,
      options: request.options,
      ticket,
    };
    // Once answered, a request's number may be used for the next.
    settle(id);
    open.set(id, { ask, callId: call.toolCallId });
    emit({ type: "permission", ask, waitMs: asks.until - Date.now() });
  }

  /** The agent took a request back, or went on: an answer would change nothing now. */
  function settle(id: JsonRpcId) {
    const ask = open.get(id)?.ask;
    if (ask) emit({ type: "permission", ask: { ...ask, ticket: undefined } });
    open.delete(id);
  }

  const onMessage = (message: unknown) => {
    const rpc = parseJsonRpc(message);
    if (rpc && "method" in rpc) {
      if ("id" in rpc && rpc.id !== undefined) return onRequest(rpc.id, rpc.method, rpc.params);
      if (rpc.method === "$/cancel_request")
        return settle(asRecord(rpc.params)?.requestId as JsonRpcId);
    }
    for (const update of collectSessionUpdates(message)) {
      run.add(update);
      if (!("toolCallId" in update) || !update.status || update.status === "pending") continue;
      for (const [id, { callId }] of open) if (callId === update.toolCallId) settle(id);
    }
  };

  emit({ type: "status", text: `ACP initialize · ${name}` });
  const init = await exchange(
    reach,
    rpcCall(
      "initialize",
      {
        protocolVersion: 1,
        clientInfo: { name: "Aperture", version: "1.0" },
        // Files go with the prompt.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
      },
      1,
    ),
    { signal },
  );
  if (!init.ok && [0, 401, 403].includes(init.status)) return failed(init.error);
  const hello = init.ok ? rpcReply(init.body) : null;
  if (!hello) {
    emit({ type: "status", text: `${name} · aperture.acp.v1` });
    const res = await exchange(
      reach,
      {
        protocol: "aperture.acp.v1",
        instruction: input.instruction,
        mode: input.mode,
        files: input.files,
        activePath: input.activePath ?? null,
      },
      { signal, onMessage },
    );
    if (!res.ok) return failed(res.error);
    const mapped = withPlainReply(run.end(), res.body, project);
    const error = rpcError(res.body);
    if (error && !hasWork(mapped)) return failed(`stopped with an error: ${error}`);
    return finish(name, mapped, notAllowed, emit);
  }
  if (hello.error) return failed(`refused to start: ${clip(hello.error.message)}`);

  const streams = reach.headers[CONNECTION_ID] ? overStreams(reach, signal, onMessage) : null;
  try {
    let deaf = await streams?.listen();
    if (deaf) return failed(deaf.error);
    const start = rpcCall("session/new", { cwd: "/", mcpServers: [] }, 2);
    const neu = await (streams?.call(start) ?? exchange(reach, start, { signal }));
    if (!neu.ok && (neu.status === 0 || streams)) return failed(neu.error);
    const session = neu.ok ? rpcReply(neu.body) : null;
    if (session?.error && session.error.code !== METHOD_NOT_FOUND)
      return failed(`refused to start: ${clip(session.error.message)}`);
    // A bridge that keeps no sessions may answer anything here.
    const given = (asRecord(session?.result) ?? asRecord(neu.ok ? neu.body : null))?.sessionId;
    const sessionId = typeof given === "string" ? given : "aperture";
    // An answer names no session, so it goes with the request. Some ids cannot be sent that way.
    if (/^[\x21-\x7e]+$/.test(sessionId)) reach.headers[SESSION_ID] = sessionId;

    deaf = await streams?.listen();
    if (deaf) return failed(deaf.error);
    emit({ type: "status", text: "session/prompt…" });
    const task = rpcCall(
      "session/prompt",
      {
        sessionId,
        prompt: [{ type: "text", text: input.instruction }],
        files: input.files,
        mode: input.mode,
        activePath: input.activePath ?? null,
      },
      3,
    );
    const prompt = await (streams?.call(task) ?? exchange(reach, task, { signal, onMessage }));
    if (signal?.aborted && !revoked?.aborted) {
      // Hanging up may not stop an agent behind a bridge. The protocol's own word for it does,
      // and an agent that waits for an answer has to get one.
      const soon = AbortSignal.timeout(CANCEL_MS);
      await send({ method: "session/cancel", params: { sessionId } }, soon);
      const outcome = { outcome: "cancelled" };
      await Promise.all([...open.keys()].map((id) => send({ id, result: { outcome } }, soon)));
    }
    if (!prompt.ok) return failed(prompt.error);
    const reply = rpcReply(prompt.body);
    if (reply?.error) return failed(`stopped with an error: ${clip(reply.error.message)}`);
    const early = EARLY_STOPS[String(asRecord(reply?.result)?.stopReason)];
    const mapped = withPlainReply(run.end(), prompt.body, project);
    if (early && !hasWork(mapped)) return failed(`${early}.`);
    const note = early && `${name} ${early}, so this may be incomplete.`;
    return finish(name, mapped, notAllowed, emit, note);
  } finally {
    await streams?.close(revoked?.aborted ? undefined : AbortSignal.timeout(CANCEL_MS));
  }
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
  notAllowed: Set<string>,
  emit: (event: AgentStreamEvent) => void,
  note?: string,
): AgentResult {
  const { edits, plan, traces } = mapped;
  const said = mapped.text.trim() || (note ? "" : `${name} finished.`);
  const left = [...notAllowed, ...mapped.refused].join("\n");
  const text = [said, note, left].filter(Boolean).join("\n\n");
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
