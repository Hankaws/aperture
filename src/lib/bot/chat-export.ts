/**
 * A conversation with your bot as Markdown, to paste into an issue or a doc or keep as a file:
 * the title, who spoke, each message and answer as written, the names of the files that came with
 * a message, what the bot looked at, and the tasks it suggested. Only the version on screen is
 * written; earlier versions (an edit, an answer written again) say they were left out. Pure.
 */
// Relative imports, so node's test runner takes this file as it is.
import type { Entry } from "./chat-saved.ts";

export type ChatExport = {
  /** The chat's name as the list shows it. */
  title: string;
  /** The bot's name, for its answers. */
  botName: string;
  entries: readonly Entry[];
  /** When it was exported. */
  at: Date;
};

function day(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** What the person wrote, kept as Markdown: answers already are, and are written as they are. */
function block(text: string): string {
  return text.trim() || "_(nothing written)_";
}

export function chatMarkdown({ title, botName, entries, at }: ChatExport): string {
  const name = botName.trim() || "Your bot";
  const lines = [
    `# ${title.trim() || "Chat"}`,
    "",
    `Exported from Aperture on ${day(at)}: you and ${name}.`,
  ];
  if (entries.some((entry) => (entry.versions?.others.length ?? 0) > 0))
    lines.push("", "_Earlier versions of edited messages and rewritten answers are not included._");
  for (const entry of entries) {
    if (entry.role === "user") {
      lines.push("", "**You**", "", block(entry.text));
      if (entry.files?.length) lines.push("", `_Attached: ${entry.files.join(", ")}_`);
      continue;
    }
    lines.push("", `**${name}**`, "");
    lines.push(
      entry.error ? `_No answer: ${entry.text.trim() || "it failed"}_` : block(entry.text),
    );
    if (entry.looked?.length) lines.push("", `_Looked at: ${entry.looked.join(", ")}_`);
    for (const card of entry.cards ?? []) {
      const where = card.number
        ? `#${card.number}`
        : card.title
          ? `a new issue, "${card.title}"`
          : "a new issue";
      const outcome = card.sent
        ? `; sent as [#${card.sent.number}](${card.sent.url})`
        : card.dismissed
          ? "; dismissed"
          : "";
      lines.push("", `_Suggested a task on ${where}${outcome}:_ ${card.task.trim()}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/** The file's name: the title, in letters and dashes, and the day. */
export function chatFileName(title: string, at: Date): string {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_-]+/g, "-")
    .slice(0, 50)
    .replace(/-+$/, "");
  return `${slug || "chat"}-${day(at)}.md`;
}
