/**
 * A diff without the keys and passwords in it, for a model. Each side of a change is read as the
 * text it is, by its file's kind, as the files an agent gets are. A file that holds secrets keeps
 * only its name. Every line stays on its number.
 */
import { parseDiff } from "../github/pull-diff.ts";
import { isSecretPath, redactSecrets } from "./redact.ts";

/** A hunk's lines, each with its mark. */
function hunkWithout(lines: string[], path: string): string[] {
  const out = [...lines];
  // Before the change, and after it.
  for (const side of [" -", " +"]) {
    const own = lines.flatMap((line, i) => (line && side.includes(line[0]!) ? [i] : []));
    const text = own.map((i) => lines[i]!.slice(1)).join("\n");
    const shown = redactSecrets(text, path, { keepLines: true });
    if (shown === text) continue;
    for (const [at, line] of shown.split("\n").entries()) {
      const i = own[at]!;
      if (line !== lines[i]!.slice(1)) out[i] = lines[i]![0] + line;
    }
  }
  return out;
}

function fileWithout(part: string): string {
  const lines = part.split("\n");
  const starts = lines.flatMap((line, i) => (line.startsWith("@@ ") ? [i] : []));
  const [file] = starts.length > 0 ? parseDiff(part) : [];
  if (!file) return part;
  const head = lines.slice(0, starts[0]);
  const { path, previousPath = path } = file;
  if (isSecretPath(path) || isSecretPath(previousPath))
    return [...head, "(It holds secrets, so its changes are not here.)", ""].join("\n");
  const hunks = starts.flatMap((start, i) => {
    // After the place git can quote a line from above it.
    const [, place = "", above = ""] = /^(@@ .*? @@)(.*)$/.exec(lines[start]!) ?? [];
    return [
      place + redactSecrets(above, path),
      ...hunkWithout(lines.slice(start + 1, starts[i + 1]), path),
    ];
  });
  return [...head, ...hunks].join("\n");
}

export const redactDiff = (diff: string): string =>
  diff
    .split(/^(?=diff --git )/m)
    .map(fileWithout)
    .join("");
