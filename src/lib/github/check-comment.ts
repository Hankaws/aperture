import type { CheckRow } from "../workspace/checks.ts";
import { verdictSentence, type Verdict } from "./check-summary.ts";
import { pullLinkPath, type PullLink } from "./pull-link.ts";

const SITE = "https://aperturesais.grok.me";
const MAX_FINDINGS = 3;

const LABELS: Record<Verdict, string> = {
  red: "Held back",
  look: "Worth a look",
  clear: "Nothing fails",
};

function plain(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  const chars = Array.from(line);
  const short = chars.length > 240 ? `${chars.slice(0, 239).join("").trimEnd()}…` : line;
  return short
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]~|]/g, "\\$&");
}

function sentence(text: string): string {
  const value = plain(text);
  return !value || /[.!?…]$/.test(value) ? value : `${value}.`;
}

/** A short comment to paste on the pull request, with a badge that opens this check. */
export function checkCommentMarkdown(
  result: {
    pull: PullLink;
    rows: CheckRow[];
    verdict: Verdict;
    ci?: string;
    notChecked?: string[];
  },
  origin: string = SITE,
): string {
  const { pull, rows, ci, notChecked = [] } = result;
  const { verdict } = result;
  const link = `${origin.replace(/\/+$/, "")}/check?pr=${pullLinkPath(pull)}&from=share`;
  const summary = verdictSentence(rows);
  const ran = rows.some((row) => row.status !== "skip" && row.status !== "running");
  const label = !ran && verdict === "clear" ? "Nothing checked" : LABELS[verdict];
  const findings = [
    ...rows.filter((row) => row.status === "fail"),
    ...rows.filter((row) => row.status === "warn"),
  ];
  const skipped = rows.filter((row) => row.status === "skip").length;
  const lines = [
    `**Aperture Check: ${label}**`,
    "",
    `**Summary:** ${sentence(
      summary.headline.startsWith("Held back: ")
        ? "This" + summary.headline.slice("Held back: this".length)
        : summary.headline,
    )}`,
  ];

  if (findings.length > 0) {
    lines.push("");
    for (const row of findings.slice(0, MAX_FINDINGS)) {
      const mark = row.status === "fail" ? "✗" : "!";
      lines.push(
        `- ${mark} **${plain(row.label)}**${row.detail.trim() ? `: ${plain(row.detail)}` : ""}`,
      );
    }
    if (findings.length > MAX_FINDINGS) {
      lines.push(`- ${findings.length - MAX_FINDINGS} more in the full check.`);
    }
  }

  const notes: string[] = [];
  if (skipped > 0)
    notes.push(`${skipped} ${skipped === 1 ? "check" : "checks"} could not run here.`);
  if (notChecked.length > 0)
    notes.push(
      `${notChecked.length} ${notChecked.length === 1 ? "file was" : "files were"} not read.`,
    );
  if (ci?.trim()) notes.push(sentence(ci));
  if (notes.length > 0) lines.push("", notes.join(" "));

  lines.push("");
  if (ran || verdict === "red") {
    const badge = verdict === "red" ? "red" : "clear";
    const alt = verdict === "red" ? "held back" : "nothing red";
    lines.push(
      `[![Checked by Aperture: ${alt}](${SITE}/badges/agent-check-${badge}.svg)](${link})`,
    );
    lines.push("");
  }
  lines.push(
    `[See the full check](${link}) · [Check a pull request with Aperture](${SITE}/check)`,
    "",
  );
  return lines.join("\n");
}
