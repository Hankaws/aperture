/**
 * A write through a connected MCP tool, from the agent's request to a person's yes: what may
 * be offered, what the card shows and what the saved chat keeps. Used by the turn, the card
 * and the server that sends it.
 */
import { isRecord } from "../guards.ts";
import { visible } from "../security/visible.ts";
import type { McpCall } from "../workspace/types.ts";

export type McpWrite = Pick<McpCall, "server" | "tool" | "args">;

/** The most the server takes, and so the most a card may offer. */
export const MAX_ARGS = 100_000;
/** Enough to know a call by, once there is nothing left to allow. */
const MAX_KEPT = 2_000;

/** The arguments exactly as they will be sent, or why they cannot be. */
export function readArgs(text: string): { args: string } | { error: string } {
  let args: unknown;
  try {
    args = JSON.parse(text || "{}");
  } catch {
    return { error: "Those arguments are not JSON." };
  }
  if (!isRecord(args)) return { error: "Those arguments are not a JSON object." };
  const sent = JSON.stringify(args);
  if (sent.length <= MAX_ARGS) return { args: sent };
  return { error: `Those arguments are ${sent.length} characters long. The most is ${MAX_ARGS}.` };
}

/** Every argument by name, whole, as the tool will get it. */
export function describeArgs(args: string): Array<{ name: string; value: string }> {
  const read = readArgs(args);
  // Cut short in the saved chat, once it was settled.
  if ("error" in read) return [{ name: "arguments", value: visible(args) }];
  return Object.entries(JSON.parse(read.args) as object).map(([name, value]) => ({
    name: visible(name),
    value: visible(typeof value === "string" && value ? value : JSON.stringify(value, null, 2)),
  }));
}

/** The writes of one turn. With nobody there to allow them none is kept, and the reply says so. */
export function holdWrites(canAsk: boolean) {
  const calls: McpCall[] = [];
  const unsent = new Set<string>();
  return {
    calls,
    /** Returns what the agent is told. */
    hold(write: McpWrite): string {
      const name = `${write.server} / ${write.tool}`;
      if (canAsk) {
        calls.push({ id: `mcp_${calls.length + 1}_${write.tool}`, ...write, status: "pending" });
        return `Staged ${name}. The user confirms it before it runs, the same as a file edit.`;
      }
      unsent.add(`Not sent: ${name} (nobody was there to allow it).`);
      return `Not sent: ${name} needs a person's yes, and nobody is there. Go on without it.`;
    },
    lines: () => [...unsent].join("\n"),
  };
}

export type McpReply = { ok: true; text: string } | { ok: false; error: string; sent: boolean };

/** What the user did with a write, for the agent: its own words only say that it asked. */
export function decision({ server, tool, args, status }: McpCall): string {
  // By whole characters: some providers refuse a message with half an emoji in it.
  const call = `${server} / ${tool} ${[...args].slice(0, 100).join("")}`;
  if (status === "pending") return `has not answered yet: ${call}`;
  if (status === "rejected") return `cancelled ${call}. Nothing was sent.`;
  if (status === "done") return `allowed ${call}. It ran.`;
  return `allowed ${call}. It failed, or its answer never came.`;
}

/** A failure that is certain: the server said no, or never got the call (`sent: false`). */
export class McpFailure extends Error {
  sent: boolean;
  constructor(message: string, sent = true) {
    super(message);
    this.sent = sent;
  }
}

/** Why a call has no result. Any other failure can come after the server did its part. */
export function failure(error: unknown, server: string): McpReply {
  if (error instanceof McpFailure) return { ok: false, error: error.message, sent: error.sent };
  return { ok: false, error: mayHaveRun(server), sent: true };
}

const CHECK = "so this may have run. Check there before you ask for it again.";
const mayHaveRun = (server: string) => `${server} did not answer properly, ${CHECK}`;
/** For a page that was reloaded, or another tab, while the one that sent it waits. */
const noAnswerYet = (server: string) =>
  `This went to ${server} and no answer has come back, ${CHECK}`;

/** What becomes of a call once Aperture replied, or did not. */
export function settled(call: McpWrite, reply: McpReply | null): Partial<McpCall> {
  if (!reply) return { status: "failed", result: mayHaveRun(call.server) };
  if (reply.ok) return { status: "done", result: reply.text };
  // Only a plain no counts. It can then be allowed once the reason is gone.
  if (reply.sent === false)
    return { status: "pending", result: `${reply.error} Nothing was sent.` };
  return { status: "failed", result: reply.error };
}

/**
 * Calls as the chat is saved, and read back. One that is on its way counts as lost: after
 * a reload nobody can tell whether it ran, so it is not offered a second time. The page that
 * waits for the answer still has it as it is, and saves what comes of it.
 */
export function savedCalls(calls: unknown): McpCall[] | undefined {
  const kept = (Array.isArray(calls) ? calls : []).filter(isCall).map((call) => {
    if (call.status === "pending") return call;
    const args = call.args.length > MAX_KEPT ? `${call.args.slice(0, MAX_KEPT - 1)}…` : call.args;
    if (call.status !== "sent") return { ...call, args };
    return { ...call, args, status: "failed" as const, result: noAnswerYet(call.server) };
  });
  return kept.length ? kept : undefined;
}

function isCall(row: unknown): row is McpCall {
  if (!isRecord(row)) return false;
  const parts = [row.id, row.server, row.tool, row.args, row.status, row.result ?? ""];
  return parts.every((part) => typeof part === "string");
}
