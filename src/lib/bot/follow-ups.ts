/**
 * What to ask next, as Grok offers under its answers: the model ends a reply
 * with a few short questions the person might ask it next, each a marker on
 * a line of its own (`[[ask: …]]`), and the chat shows them as chips under
 * the newest answer. Tapping one asks it. The markers stay in the saved
 * text, as `[[go:…]]` buttons do, and are taken out wherever it is shown.
 * Pure, for tests.
 */

/** Suggestions shown at most, and how long one may be before it is left out. */
export const FOLLOW_UPS = { max: 3, chars: 90 } as const;

/** A suggestion. A `]` inside the question is fine (`arr[0]`); the marker ends at `]]`. */
const ASK = /\[\[ask:\s*((?:(?!\]\])[\s\S])*)\]\]/gi;

/** An open task-list box, the way a GitHub reply offers a next step. */
const BOX = /^\s*[-*] \[ \] (.+)$/;

function boxAsks(text: string): string[] {
  const asks: string[] = [];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const match = BOX.exec(line);
    if (!match) continue;
    const ask = match[1]!.replace(/\s+/g, " ").trim();
    if (!ask || ask.length > FOLLOW_UPS.chars) continue;
    if (asks.some((a) => a.toLowerCase() === ask.toLowerCase())) continue;
    if (asks.length >= FOLLOW_UPS.max) break;
    asks.push(ask);
  }
  return asks;
}

/** What the model is told, beside each chat's own rules. `examples`: two of the chat's kind. */
export function followUpRules(examples: [string, string]): string {
  return [
    "End each answer with two or three short questions the person might want to ask you next, each on a line of its own as [[ask: <question>]]. Write them as the person would ask, in their words, under 60 characters each, each a real next step from your answer, never a repeat of what they just asked.",
    `For example: [[ask: ${examples[0]}]] [[ask: ${examples[1]}]]`,
    "Leave them out when the answer is a greeting, a thank-you or a one-line acknowledgement.",
  ].join(" ");
}

/**
 * A reply's text without its `[[ask: …]]` markers, and the questions they
 * hold: each once, none empty or too long, at most three. A line that held
 * only markers goes; any other just loses them. With no markers, an open
 * task-list box (`- [ ] …`) is a suggestion too, and the line stays. A box
 * inside a code sample is an example, not a suggestion.
 */
export function replyFollowUps(text: string): { text: string; asks: string[] } {
  const asks: string[] = [];
  for (const [, raw] of text.matchAll(ASK)) {
    const ask = (raw ?? "").replace(/\s+/g, " ").trim();
    if (!ask || ask.length > FOLLOW_UPS.chars) continue;
    if (asks.some((a) => a.toLowerCase() === ask.toLowerCase())) continue;
    if (asks.length < FOLLOW_UPS.max) asks.push(ask);
  }
  if (!/\[\[ask:/i.test(text)) {
    if (asks.length === 0) asks.push(...boxAsks(text));
    return { text, asks };
  }
  const clean = text
    .split("\n")
    .flatMap((line) => {
      const bare = line.replace(ASK, "");
      if (bare === line) return [line];
      if (/^\s*([-*]\s*)?$/.test(bare)) return [];
      return [bare.replace(/(\S) {2,}(?=\S)/g, "$1 ").trimEnd()];
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: clean, asks };
}
