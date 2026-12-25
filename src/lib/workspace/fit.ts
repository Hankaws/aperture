/**
 * A staged change waits for Apply, and the person goes on typing in its files.
 * What is shown, checked and applied is the change on each file as it is now, so
 * both stay. Where both changed the same lines nothing is guessed: Apply waits
 * until the person picks. None of this is stored: the chat keeps each edit as it
 * was made, and undoing what was typed gives that edit back.
 */
import { redactSecrets } from "../security/redact.ts";
import { LESSONS_PATH } from "./lessons.ts";
import { mergeLines, placesOf, type Clash } from "./merge3.ts";
import type { ProposedEdit } from "./types.ts";

/** A waiting edit on its file as it is now: `oldText` is that file, `newText` what Apply writes. */
export type FittedEdit = ProposedEdit & {
  /** The file changed while the edit waited, so what the checks find may not be the agent's doing. */
  carried?: true;
  /** Both changed the same lines. `newText` has the change's, and is not applied until one side is picked. */
  clash?: {
    /** What happened, said after the file's name. */
    text: string;
    /** Where to look in the file, from 1. */
    line: number;
    /** The new text with the file's own lines instead. Null when that leaves nothing of the edit. */
    mine: string | null;
  };
};

/** Whether the change was made on the agent's copy of the file, and each of these lines has a value hidden there. */
function onHidden(edit: ProposedEdit, now: string, clashes: Clash[]): boolean {
  if (!edit.oldText.includes("[redacted")) return false;
  const shown = new Set(redactSecrets(now, edit.path).split("\n"));
  return clashes.every(({ ours }) => ours.some((line) => !shown.has(line)));
}

function fit(edit: ProposedEdit, file: string | undefined): FittedEdit {
  // The app writes the lessons itself, and takes their file away with the last of them.
  const lessons = edit.path === LESSONS_PATH;
  const now = lessons ? (file ?? "") : file;
  let base = edit.oldText;
  let change = edit.newText;
  // The editor writes \n: a file that came with \r\n has changed on every line once typed in.
  if (now && !now.includes("\r\n") && base.includes("\r\n")) {
    base = base.replaceAll("\r\n", "\n");
    change = change.replaceAll("\r\n", "\n");
  }
  if (now === undefined ? base === "" || edit.deleted : now === base)
    return { ...edit, oldText: base, newText: change };
  const onNow = { ...edit, oldText: now ?? "", newText: change, carried: true as const };
  const eitherOr = (text: string) => ({ ...onNow, clash: { text, line: 1, mine: null } });
  if (now === undefined) return eitherOr("was removed while this change waited");
  if (edit.deleted) return eitherOr("changed while its removal waited");
  const merged = mergeLines(base, now, change);
  if (!merged)
    return eitherOr(
      "changed too much while this change waited to keep both: the change replaces all of it",
    );
  const { clashes, text } = merged;
  if (clashes.length === 0 || lessons)
    return { ...onNow, newText: text(({ ours, theirs }) => [...ours, ...theirs]) };
  const mine = text(({ ours }) => ours);
  const places = placesOf(clashes);
  return {
    ...onNow,
    newText: text(({ theirs }) => theirs),
    clash: {
      text: onHidden(edit, onNow.oldText, clashes)
        ? `has a value hidden from the agent at ${places}, and this change writes over it`
        : `also changed at ${places} while this change waited`,
      line: clashes[0]!.line,
      mine: mine === now ? null : mine,
    },
  };
}

/** On the last two texts of its file: as it is, and as applying another copy would leave it (copies.ts). */
const known = new WeakMap<ProposedEdit, { file: string | undefined; fitted: FittedEdit }[]>();

/**
 * Waiting edits, one per file and on the file as it is now: the last one, which
 * holds those that waited before it. The same texts give the same objects, so
 * the editor can tell on every key press that nothing about a file changed.
 */
export function fitEdits(edits: ProposedEdit[], files: Record<string, string>): FittedEdit[] {
  const last = new Map(edits.map((edit) => [edit.path, edit]));
  return [...last].map(([path, edit]) => {
    const file = Object.hasOwn(files, path) ? files[path] : undefined;
    const seen = known.get(edit) ?? [];
    const was = seen.find((one) => one.file === file);
    if (was) return was.fitted;
    const fitted = fit(edit, file);
    known.set(edit, [{ file, fitted }, ...seen.slice(0, 1)]);
    return fitted;
  });
}

/** Waiting edits as the agent is sent them: lines the person changed too are the person's. */
export function asPersonLeft(edits: FittedEdit[]): ProposedEdit[] {
  return edits.flatMap(({ carried: _, clash, ...edit }) =>
    !clash ? [edit] : clash.mine === null ? [] : [{ ...edit, newText: clash.mine }],
  );
}
