/**
 * The thread the task came from, as the agent reads it: the issue or pull
 * request, its recent comments and, on a pull request, its diff. People wrote
 * all of it, so the run passes it as context, never as rules (see BOT_RULES),
 * and only what the maintainer who asked can see of it (`shownText`), without
 * a key or a password someone put there.
 */
import { shownText, withoutUnseen } from "../../../src/lib/bot/shown-text.ts";
import { redactDiff } from "../../../src/lib/security/redact-diff.ts";
import { redactSecrets } from "../../../src/lib/security/redact.ts";
import type { Command } from "./event.ts";
import type { ThreadComment } from "./github.ts";

export const CONTEXT_LIMITS = { comments: 20, commentChars: 2_000, total: 12_000, diff: 20_000 };

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max)}\n… (cut at ${max} characters)`;
const shown = (text: string, max: number) => clip(redactSecrets(shownText(text)).trim(), max);

export function threadContext(
  command: Command,
  comments: ThreadComment[],
  diff: string | null,
): string {
  const kind = command.isPull ? "Pull request" : "Issue";
  const parts = [
    `${kind} #${command.number}: ${redactSecrets(withoutUnseen(command.title))}`,
    shown(command.body, 4_000),
  ];
  const recent = comments
    // The bot's own replies and the asking comment itself add nothing, but for
    // the reply a follow-up answers.
    .filter(
      (c) => (c.authorType !== "Bot" || c.id === command.follows) && c.id !== command.commentId,
    )
    .slice(-CONTEXT_LIMITS.comments);
  if (recent.length > 0) {
    parts.push("Comments, oldest first:");
    for (const c of recent)
      parts.push(
        `${c.id === command.follows ? "Aperture Bot (the reply this follows)" : `@${c.author}`}: ${shown(c.body, CONTEXT_LIMITS.commentChars)}`,
      );
  }
  let text = clip(parts.filter(Boolean).join("\n\n"), CONTEXT_LIMITS.total);
  if (diff) text += `\n\nThe pull request's diff:\n${clip(redactDiff(diff), CONTEXT_LIMITS.diff)}`;
  return text;
}
