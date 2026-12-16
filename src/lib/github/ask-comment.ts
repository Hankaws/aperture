import { DEFAULT_TRIGGER } from "../bot/tasks.ts";

/** A one-word command the bot runs as itself, not as "do what this issue asks". */
const SHORT = /^(check|review|look)$/i;

export function isShortAsk(task: string): boolean {
  return SHORT.test(task.trim());
}

/**
 * The comment that asks the bot. On an existing issue it is `/aperture` plus
 * the task. On a new issue the issue says it all, so the comment is
 * `/aperture` alone, unless the task is a short command: `/aperture look`
 * must be the comment, or the bot does what the title asks instead.
 */
export function botAskComment(task: string, existing: boolean): string {
  const words = task.trim();
  return existing || isShortAsk(words) ? `${DEFAULT_TRIGGER} ${words}`.trim() : DEFAULT_TRIGGER;
}
