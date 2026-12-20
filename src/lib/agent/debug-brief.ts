/**
 * What Composer is told when the person picked Debug. Their words stay in the
 * chat; this is what the model reads.
 */
export const DEBUG_BRIEF = [
  "Work as a debugger.",
  "Start from the failure: the red check, the error, or the step that shows it.",
  "Name the cause as path:line before any edit.",
  "Then propose the smallest change that fixes that cause, and the one test that would have caught it.",
  "Do not refactor code the bug does not touch.",
  "Do not call it fixed until a check says so.",
].join(" ");

export function debugInstruction(task: string): string {
  const text = task.replace(/\s+/g, " ").trim();
  return text ? `${DEBUG_BRIEF}\n\n${text}` : DEBUG_BRIEF;
}
