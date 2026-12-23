/** Messages to and from an agent on someone else's server. */
import { readCapped } from "../security/read-capped.ts";
import { redactSecrets } from "../security/redact.ts";
import { acpFetch } from "./endpoint.server.ts";
import { parseJsonRpc, type JsonRpcId } from "./protocol.ts";

export type RpcOk = { ok: true; body: unknown };
export type RpcFail = { ok: false; status: number; error: string };

/** Where an agent is, and what tells it which run a request belongs to. */
export type Reach = {
  endpoint: string;
  token: string | null;
  headers: Record<string, string>;
};

export const CONNECTION_ID = "Acp-Connection-Id";
export const SESSION_ID = "Acp-Session-Id";

/** Room for a whole project written back, and its progress. */
const MAX_REPLY_BYTES = 8_000_000;
const HUNG_UP: RpcFail = {
  ok: false,
  status: 0,
  error: "hung up before its reply was complete.",
};

type Exchange = {
  method?: "POST" | "GET" | "DELETE";
  signal?: AbortSignal;
  /** Gets each message of a good reply as it arrives, or the whole reply if it is one. */
  onMessage?: (message: unknown) => void;
  /** The agent has opened a stream. Its messages follow. */
  onOpen?: () => void;
  /** What an agent that says no has refused. */
  what?: string;
};

/** One request to the agent, and all that comes back. */
export async function exchange(
  reach: Reach,
  payload: unknown,
  { method = "POST", signal, onMessage, onOpen, what = "the run" }: Exchange = {},
): Promise<RpcOk | RpcFail> {
  let opened: Awaited<ReturnType<typeof acpFetch>>;
  try {
    opened = await acpFetch(reach.endpoint, {
      method,
      headers: {
        ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
        Accept:
          method === "GET"
            ? "text/event-stream"
            : "application/json, application/x-ndjson, text/event-stream",
        ...(reach.token ? { Authorization: `Bearer ${reach.token}` } : {}),
        ...reach.headers,
      },
      body: method === "POST" ? JSON.stringify(payload) : undefined,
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
    if (res.ok) keepWhatComesBack(reach, res.headers);
    const contentType = res.headers.get("content-type") ?? "";
    const streamed =
      res.ok && (contentType.includes("text/event-stream") || contentType.includes("ndjson"));
    if (streamed) onOpen?.();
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
      return HUNG_UP;
    }
    if (raw === null) {
      return { ok: false, status: 0, error: "sent a reply over 8 MB, which was not read." };
    }
    if (!res.ok) {
      const why = rpcError(tryJson(raw)) ?? (contentType.includes("html") ? "" : clip(raw));
      return {
        ok: false,
        status: res.status,
        error: `refused ${what} (${res.status})${why ? `: ${why}` : "."}`,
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

/** The connection's name, and the cookies that lead a load balancer back to the machine it is on. */
function keepWhatComesBack(reach: Reach, headers: Headers) {
  const connection = headers.get(CONNECTION_ID);
  if (connection) reach.headers[CONNECTION_ID] = connection;
  const pairs = [
    ...(reach.headers.Cookie?.split("; ") ?? []),
    ...headers.getSetCookie().map((cookie) => cookie.split(";")[0]!.trim()),
  ];
  const cookies = new Map(pairs.map((pair) => [pair.split("=")[0], pair]));
  if (cookies.size) reach.headers.Cookie = [...cookies.values()].join("; ");
}

/**
 * The protocol's own way over HTTP, still a draft: the agent names the connection
 * in its first reply, takes each message in a request of its own, and says
 * everything on streams that were opened for it.
 */
export function overStreams(
  reach: Reach,
  signal: AbortSignal | undefined,
  onMessage: (message: unknown) => void,
) {
  const hangUp = new AbortController();
  const until = signal ? AbortSignal.any([signal, hangUp.signal]) : hangUp.signal;
  const replies = new Map<JsonRpcId, (reply: RpcOk | RpcFail) => void>();
  let streams = 0;
  /** Why no more replies will come. */
  let lost: RpcFail | null = null;

  const take = (message: unknown) => {
    const rpc = parseJsonRpc(message);
    const reply = rpc && !("method" in rpc) && replies.get(rpc.id!);
    if (reply) reply({ ok: true, body: message });
    else onMessage(message);
  };

  return {
    /** Opens the next stream: the connection's, then its session's. Null once it is open. */
    listen(): Promise<RpcFail | null> {
      const mine = ++streams;
      lost = null;
      return new Promise((opened) => {
        const listening = { method: "GET" as const, signal: until, onMessage: take };
        void exchange(reach, undefined, { ...listening, onOpen: () => opened(null) }).then(
          (end) => {
            const why = end.ok ? HUNG_UP : end;
            opened(why);
            // The session's stream carries the run. The connection's may close behind it.
            if (mine !== streams) return;
            lost = why;
            for (const reply of replies.values()) reply(why);
          },
        );
      });
    },
    async call(rpc: { id: JsonRpcId; method: string }): Promise<RpcOk | RpcFail> {
      if (lost) return lost;
      const reply = new Promise<RpcOk | RpcFail>((resolve) => replies.set(rpc.id, resolve));
      const sent = await exchange(reach, rpc, { signal: until, onMessage: take });
      return sent.ok ? reply : sent;
    },
    /** Hangs up, and says goodbye to an agent that may still hear from this account. */
    async close(goodbye?: AbortSignal) {
      hangUp.abort();
      if (goodbye) await exchange(reach, undefined, { method: "DELETE", signal: goodbye });
    },
  };
}

/** Does no more than `max` things at once. The rest wait their turn. */
export function atMost(max: number) {
  const waiting: (() => void)[] = [];
  let running = 0;
  return async (work: () => Promise<unknown>) => {
    if (running < max) running++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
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
export function clip(text: string): string {
  return redactSecrets(text.replace(/\s+/g, " ").trim()).slice(0, 240);
}

/** The reply to a request, which a stream carries after its notifications. */
export function rpcReply(
  body: unknown,
): { result?: unknown; error?: { code: number; message: string } } | null {
  for (const item of Array.isArray(body) ? [...body].reverse() : [body]) {
    const message = parseJsonRpc(item);
    if (message && !("method" in message)) return message;
  }
  return null;
}

export function rpcError(body: unknown): string | null {
  const rec = asRecord(body);
  const error = rpcReply(body)?.error?.message ?? asRecord(rec?.error)?.message ?? rec?.error;
  return typeof error === "string" && error ? clip(error) : null;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
