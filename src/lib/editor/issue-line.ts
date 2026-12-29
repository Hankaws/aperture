// The review strip needs line numbers before the CodeMirror pane loads.
export function lineOfIssue(text: string): number | null {
  const match = /\bat line (\d+)\b/.exec(text);
  if (!match) return null;
  const line = Number(match[1]);
  return Number.isInteger(line) && line >= 1 ? line : null;
}
