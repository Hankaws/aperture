import { redactSecrets } from "../security/redact.ts";
import { lineDiff } from "./apply-edit.ts";
import { putBack } from "./hidden-values.ts";
import type { DiffNote, ProposedEdit } from "../workspace/types.ts";

export const REDACTED_LINE_NOTE =
  "This edit changes a line Aperture hid from the agent ([redacted]). Applying it would replace the real value. Make this change by hand.";
export const REDACTED_COPY_NOTE =
  "This edit writes [redacted] where Aperture hid a value from the agent. Applying it leaves the real value out, so put that in by hand.";
export const REDACTED_GONE_NOTE =
  "This edit takes out a value Aperture hid from the agent. Check that nothing needs it before you apply.";

/** All that a note can say about a hidden value. An edit has each at most once. */
const ABOUT_HIDDEN = [REDACTED_LINE_NOTE, REDACTED_COPY_NOTE, REDACTED_GONE_NOTE];

/** What the agent is told about the hidden values in the files it is shown. */
export const REDACTED_RULE =
  "[redacted] in a file stands for a real value that is kept from you. Leave it in its place, under the name it has, and the value stays. Do not copy it anywhere else: have the code read the value from where it is.";

/** An edit that waits with the reason on it: a note holds up Apply until it is read. */
function held<T extends ProposedEdit>(
  edit: T,
  text: string,
  line?: Omit<DiffNote, "id" | "text">,
): T {
  const notes = edit.notes ?? [];
  if (notes.some((note) => note.text === text)) return edit;
  const at = line ?? { excerpt: "", type: "eq" as const };
  const id = `redacted_${ABOUT_HIDDEN.indexOf(text)}_${edit.id}`;
  return { ...edit, notes: [...notes, { id, ...at, text }] };
}

/** Held up for a [redacted] it would write, on the first changed line that shows it. */
function lost<T extends ProposedEdit>(edit: T, text = REDACTED_LINE_NOTE): T {
  const rows = lineDiff(edit.oldText, edit.newText).filter((row) => row.text.includes("[redacted"));
  // The line it would write, else the line it would remove.
  const line = rows.find((row) => row.type === "add") ?? rows.find((row) => row.type === "del");
  return held(edit, text, line && { excerpt: line.text.slice(0, 80), type: line.type });
}

/** Held up for a value it takes out, on the line that comes instead or after it: a note never holds the value. */
function taken<T extends ProposedEdit>(edit: T, gone: string[]): T {
  const rows = lineDiff(edit.oldText, edit.newText);
  const starts = gone.map((value) => value.split("\n")[0]!);
  const at = rows.findIndex(
    (row) => row.type === "del" && starts.some((start) => row.text.includes(start)),
  );
  const line = rows
    .slice(Math.max(at, 0))
    .find((row) => row.type !== "del" && redactSecrets(row.text, edit.path) === row.text);
  return held(
    edit,
    REDACTED_GONE_NOTE,
    line && { excerpt: line.text.slice(0, 80), type: line.type },
  );
}

const says = (edit: ProposedEdit, ...texts: string[]) =>
  (edit.notes ?? []).some((note) => texts.includes(note.text));
/** Whether applying this edit would write [redacted] where a real value belongs. */
export const losesValue = (edit: ProposedEdit): boolean =>
  says(edit, REDACTED_LINE_NOTE, REDACTED_COPY_NOTE);
/** Whether applying it takes a hidden value out of the file, and writes nothing in its place that is not the agent's own. */
export const takesValue = (edit: ProposedEdit): boolean => says(edit, REDACTED_GONE_NOTE);

/**
 * The notes of an edit that writes only `newText` now, because the person dropped or chose lines of it. A
 * note goes with its line. What one says about a hidden value is worked out again from the lines that are
 * left: another of them may still write [redacted].
 */
export function notesLeft(edit: ProposedEdit, newText: string): DiffNote[] {
  const rows = lineDiff(edit.oldText, newText);
  const lines = (diff: typeof rows) =>
    new Set(diff.flatMap(({ type, text }) => (type === "eq" ? [] : [text.slice(0, 80)])));
  const [was, now] = [lines(lineDiff(edit.oldText, edit.newText)), lines(rows)];
  const notes = (edit.notes ?? []).filter(
    ({ excerpt, text }) =>
      !ABOUT_HIDDEN.includes(text) && (!excerpt || !was.has(excerpt) || now.has(excerpt)),
  );
  let left: ProposedEdit = { ...edit, newText, notes };
  if (rows.some((row) => row.type === "add" && row.text.includes("[redacted")))
    for (const text of [REDACTED_LINE_NOTE, REDACTED_COPY_NOTE])
      if (says(edit, text)) left = lost(left, text);
  if (takesValue(edit)) {
    const shown = new Set(redactSecrets(edit.oldText, edit.path).split("\n"));
    const gone = rows.flatMap(({ type, text }) => (type === "del" && !shown.has(text) ? text : []));
    if (gone.length > 0) left = taken(left, gone);
  }
  return left.notes ?? [];
}

/** The files as the agent had them: the staged edits a follow-up turn sends are on top (`runLoop`). */
function overlay(files: Record<string, string>, pending: ProposedEdit[]): Record<string, string> {
  const next = { ...files };
  for (const edit of pending) {
    if (edit.status !== "pending") continue;
    if (edit.deleted) delete next[edit.path];
    else next[edit.path] = edit.newText;
  }
  return next;
}

/** Whether a text says [redacted] on its line `at` where a value would be hidden, by the name before it. */
function isBlank(lines: string[], at: number, path: string): boolean {
  // It looks drawn at random: after a name such as `token` only such a value is hidden.
  const filled = lines[at]!.replace(/\[redacted[^\]\n]*\]/g, "a1B2c3D4e5F6g7H8i9");
  // The name can be on the line above, and in YAML the value is further in than that.
  const shown = redactSecrets(`${lines[at - 1] ?? ""}\n  ${filled}`, path);
  return shown.split("\n").at(-1)!.includes("[redacted");
}

/**
 * Whether the agent wrote [redacted] into the file at `path` for a value it was not shown: on a line
 * that was not there (`was`), and that it saw like this in one of the files, or where a secret stands.
 */
function copiesHidden(
  path: string,
  text: string,
  was: string,
  files: Record<string, string>,
): boolean {
  if (!text.includes("[redacted")) return false;
  const lines = (from: string) => from.split("\n").map((line) => line.trim());
  const there = new Set(lines(was));
  const now = lines(text);
  const copied = now.filter((line) => line.includes("[redacted") && !there.has(line));
  if (copied.length === 0) return false;
  // A project that says [redacted] itself may well have more of it, as in the tests of its own log.
  if (
    !Object.values(files).some((real) => real.includes("[redacted")) &&
    now.some((line, at) => copied.includes(line) && isBlank(now, at, path))
  )
    return true;
  return Object.entries(files).some(([path, real]) => {
    // Hiding every file again would take long, and a hidden line still has what is before its value.
    const near = copied.filter((line) => real.includes(line.slice(0, line.indexOf("[redacted"))));
    if (near.length === 0) return false;
    const own = new Set(lines(real));
    const shown = new Set(lines(redactSecrets(real, path)));
    return near.some((line) => shown.has(line) && !own.has(line));
  });
}

/** An edit made on what the agent saw of `real` (the file at `path`), carried onto that real text. */
function onReal<T extends ProposedEdit>(edit: T, path: string, real: string, oldText: string): T {
  const put = putBack(path, real, edit.newText);
  if (!put) return lost(edit);
  const next = { ...edit, oldText, newText: put.text };
  const rest = put.gone.length > 0 ? taken(next, put.gone) : next;
  return put.copied ? lost(rest, REDACTED_COPY_NOTE) : rest;
}

/**
 * Edits built on the redacted copy of a file, carried onto its real text:
 * lines the agent did not touch keep their real value. `files` and `pending`
 * are what the request sent (real text). An edit whose file differs for any
 * other reason is returned as it is, held up when it would write [redacted].
 */
export function restoreRedacted<T extends ProposedEdit>(
  edits: T[],
  files: Record<string, string>,
  pending: ProposedEdit[] = [],
): T[] {
  // What the agent edited: the sent files with the staged edits on top, then redacted.
  const seen = overlay(files, pending);
  // Walked in order, so a second edit to a file merges onto the first one's real text.
  const working = { ...seen };
  const settled = (edit: T, was: string): T => {
    if (losesValue(edit)) return edit;
    working[edit.path] = edit.newText;
    return copiesHidden(edit.path, edit.newText, was, seen) ? lost(edit, REDACTED_COPY_NOTE) : edit;
  };
  return edits.map((edit) => {
    const now = working[edit.path];
    if (edit.deleted) {
      // Left on what the agent saw, the file would look changed while its removal waited.
      const seenSo = now !== undefined && now !== edit.oldText;
      return seenSo && redactSecrets(now, edit.path) === edit.oldText
        ? { ...edit, oldText: now }
        : edit;
    }
    if (now === undefined) {
      // A file the agent moved was another one: what was hidden in it is put back from there.
      const from = edit.movedFrom ?? "";
      const was = seen[from];
      const moved = was !== undefined && edit.newText.includes("[redacted");
      return settled(moved ? onReal(edit, from, was, edit.oldText) : edit, "");
    }
    const shown = redactSecrets(now, edit.path);
    // An edit to a staged file starts from that edit's real text: the loop folds the two into
    // one, so only the new text is on the redacted copy. A background job's edits come back
    // without the staged ones it was sent, and theirs is the text of the file itself.
    const folded =
      edit.oldText === now ||
      pending.some(
        (staged) =>
          staged.status === "pending" &&
          staged.path === edit.path &&
          staged.oldText === edit.oldText,
      );
    if (shown !== now && (edit.oldText === shown || folded))
      return settled(onReal(edit, edit.path, now, folded ? edit.oldText : now), now);
    if (edit.oldText === now) return settled(edit, now);
    working[edit.path] = edit.newText;
    return edit.newText.includes("[redacted") && !now.includes("[redacted") ? lost(edit) : edit;
  });
}
