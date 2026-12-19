/**
 * Stop-hook adapters: run the check, then tell Claude Code, Cursor, Codex or
 * Copilot to keep going once when the result is red, so the agent can fix it
 * before it finishes. A second red on the same turn is left alone: the agent
 * already had one chance, which is how the editor sends a change back.
 */
import type { Result } from "./main.ts";

export const HOOK_ADAPTERS = ["claude", "cursor", "codex", "copilot"] as const;
export type HookAdapter = (typeof HOOK_ADAPTERS)[number];

export type HookInput = {
  status?: unknown;
  loop_count?: unknown;
  loopCount?: unknown;
  stop_hook_active?: unknown;
  stopHookActive?: unknown;
  hook_event_name?: unknown;
  hookEventName?: unknown;
};

export type HookOutput = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export function isHookAdapter(value: string): value is HookAdapter {
  return (HOOK_ADAPTERS as readonly string[]).includes(value);
}

/** JSON a hook process received on stdin, or an empty object when there was none. */
export function parseHookInput(raw: string): HookInput {
  const text = raw.trim();
  if (!text) return {};
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as HookInput) : {};
  } catch {
    return {};
  }
}

/**
 * The agent was already sent back once on this turn: Cursor's loop_count,
 * or stop_hook_active on Claude Code, Codex and Copilot.
 */
export function alreadyTriedOnce(input: HookInput): boolean {
  if (input.stop_hook_active === true || input.stopHookActive === true) return true;
  const loops = input.loop_count ?? input.loopCount;
  return typeof loops === "number" && Number.isFinite(loops) && loops >= 1;
}

/** Cursor only consumes a follow-up when the agent completed its turn. */
export function cursorAllowsFollowup(input: HookInput): boolean {
  return input.status === undefined || input.status === "completed";
}

function feedback(result: Result): string {
  return [
    "Aperture Agent Check found problems in this change. Fix every red check before you finish.",
    "",
    result.text.trim(),
  ].join("\n");
}

/**
 * What the hook process should print and exit with, for this adapter and result.
 * Clear (or a second attempt) always exits 0 and prints nothing that would
 * send the agent back.
 */
export function hookOutput(
  adapter: HookAdapter,
  result: Result,
  input: HookInput = {},
): HookOutput {
  const silent: HookOutput = { exitCode: 0, stdout: "", stderr: "" };
  if (alreadyTriedOnce(input)) return silent;
  if (adapter === "cursor" && !cursorAllowsFollowup(input)) return silent;
  if (result.verdict !== "red" || result.exitCode === 0) return silent;
  const reason = feedback(result);
  if (adapter === "claude") {
    // Exit 2 plus stderr is the documented way a Stop hook sends Claude back:
    // https://code.claude.com/docs/en/hooks and https://code.claude.com/docs/en/best-practices
    return { exitCode: 2, stdout: "", stderr: reason };
  }
  if (adapter === "cursor") {
    // https://cursor.com/docs/hooks — followup_message is submitted as the next user message.
    return { exitCode: 0, stdout: `${JSON.stringify({ followup_message: reason })}\n`, stderr: "" };
  }
  // Codex: https://learn.chatgpt.com/docs/hooks
  // Copilot: https://docs.github.com/en/copilot/reference/hooks-reference
  return {
    exitCode: 0,
    stdout: `${JSON.stringify({ decision: "block", reason })}\n`,
    stderr: "",
  };
}
