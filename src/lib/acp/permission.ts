/**
 * What an outside agent asks before it acts, and what a person is shown of it.
 * Used by the run, the card and the saved chat.
 */
import { isRecord } from "../guards.ts";
import { redactSecrets } from "../security/redact.ts";
import { diffRows } from "../workspace/board.ts";
import type { AcpToolCallUpdate } from "./protocol.ts";

/** `kind` is `allow_once`, `allow_always`, `reject_once` or `reject_always`. */
export type PermissionOption = { id: string; name: string; kind: string };

export type AgentPermission = {
  id: string;
  agent: string;
  /** The kind of step, in the protocol's words: `execute`, `edit`, `fetch`… */
  kind: string;
  /** All the agent said of the step. Not cut while it waits: nobody can allow what they cannot see. */
  what: string;
  options: PermissionOption[];
  /** Lets the server pass an answer on. Gone once the agent no longer waits, and never saved. */
  ticket?: string;
  /** When the run ends, by this browser's clock. */
  until?: number;
  /** The option the person picked, by name. */
  answer?: string;
};

export function isWaiting(ask: AgentPermission): boolean {
  return Boolean(ask.ticket && !ask.answer);
}

const MAX_SHOWN = 100_000;
/** Enough to know a step by, once there is nothing left to answer. */
const MAX_KEPT = 2_000;
export const MAX_OPTION = 500;
export const MAX_TICKET = 20_000;

export function readPermission(
  params: unknown,
): { call: AcpToolCallUpdate; options: PermissionOption[] } | null {
  if (!isRecord(params) || !isRecord(params.toolCall)) return null;
  const call = params.toolCall as AcpToolCallUpdate;
  if (typeof call.toolCallId !== "string") return null;
  const options = (Array.isArray(params.options) ? params.options : []).flatMap((row) =>
    isRecord(row) &&
    typeof row.optionId === "string" &&
    row.optionId.length <= MAX_OPTION &&
    typeof row.name === "string" &&
    row.name.length <= MAX_OPTION
      ? [{ id: row.optionId, name: oneLine(row.name), kind: String(row.kind) }]
      : [],
  );
  return options.length ? { call, options } : null;
}

/** The whole step in the agent's own words, or null when there is too much to show. */
export function describeCall(call: AcpToolCallUpdate): string | null {
  const records = (list: unknown) => (Array.isArray(list) ? list.filter(isRecord) : []);
  // Some agents put the command in backticks.
  const title = String(call.title ?? "").replace(/^`([^`]*)`$/, "$1");
  const blocks = records(call.content);
  const diffs = blocks.filter((block) => block.type === "diff");
  const paths = new Set(records(call.locations).map((at) => at.path));
  for (const { path } of diffs) paths.delete(path);
  const lines = [title, ...[...paths].map(String), ...diffs.map(changeOf)];
  const shown = [null, title, ...diffs.flatMap((diff) => [diff.path, diff.oldText, diff.newText])];
  for (const [name, value] of Object.entries(isRecord(call.rawInput) ? call.rawInput : {})) {
    if (shown.includes(value)) continue;
    lines.push(`${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
  }
  for (const block of blocks) {
    if (diffs.includes(block)) continue;
    const inner = isRecord(block.content) ? block.content : block;
    lines.push(typeof inner.text === "string" ? inner.text : JSON.stringify(inner));
  }
  const what = [...new Set(lines.map((line) => line.trim()))].filter(Boolean).join("\n");
  return what.length > MAX_SHOWN ? null : visible(redactSecrets(what)) || "It did not say what.";
}

const SIGN = { add: "+", del: "-", eq: " " };

/** Every line a change takes out or puts in, with a few around them. */
function changeOf({ path, oldText, newText }: Record<string, unknown>): string {
  const before = typeof oldText === "string" ? oldText : "";
  const after = typeof newText === "string" ? newText : "";
  // A file that is not there has no lines, though an empty text has one.
  const none = !before ? "del" : !after ? "add" : null;
  const rows = diffRows(before, after)
    .filter((row) => row.type !== none)
    .map((row) =>
      row.type === "gap" ? `··· ${row.lines} unchanged` : `${SIGN[row.type]} ${row.text}`,
    );
  return [String(path), ...rows].join("\n");
}

/** The first line, for a list of what was not allowed. */
export function titleOf(call: AcpToolCallUpdate): string {
  return oneLine(String(call.title || call.kind || "a step")).slice(0, 120);
}

/** Text that reorders or hides itself could make one command look like another. */
function visible(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (char) =>
      char === "\n" || char === "\t" ? char : `\\u{${char.codePointAt(0)!.toString(16)}}`,
    );
}

function oneLine(text: string): string {
  return visible(redactSecrets(text.replace(/\s+/g, " ").trim()));
}

/**
 * The answer when there is nobody to give one: no, this once. A lasting no is a
 * choice too, and nobody made it.
 */
export function declineOnce(options: PermissionOption[]) {
  const no = options.find((option) => option.kind === "reject_once");
  return no ? { outcome: "selected", optionId: no.id } : { outcome: "cancelled" };
}

/** The requests with this one added, or brought up to date. An answer already given stays. */
export function withPermission(asks: AgentPermission[] = [], ask: AgentPermission) {
  if (!asks.some((row) => row.id === ask.id)) return [...asks, ask];
  return asks.map((row) => (row.id === ask.id ? { ...ask, answer: row.answer } : row));
}

/** Requests of a run that is over: what was asked and answered, and nothing to answer with. */
export function closedPermissions(asks: unknown): AgentPermission[] | undefined {
  const kept = (Array.isArray(asks) ? asks : []).flatMap((ask) =>
    isRecord(ask) &&
    typeof ask.id === "string" &&
    typeof ask.agent === "string" &&
    typeof ask.what === "string"
      ? [
          {
            id: ask.id,
            agent: ask.agent,
            kind: String(ask.kind),
            what: ask.what.length > MAX_KEPT ? `${ask.what.slice(0, MAX_KEPT - 1)}…` : ask.what,
            options: [],
            ...(typeof ask.answer === "string" ? { answer: ask.answer } : {}),
          },
        ]
      : [],
  );
  return kept.length ? kept : undefined;
}
