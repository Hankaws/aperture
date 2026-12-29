import type { ChatMessage, ProposedEdit } from "./types";
import { hiddenIn, onOneLine, shownPart } from "../security/hidden-in.ts";
import { isSecretPath, redactSecrets } from "../security/redact.ts";
import { openCopyIds, pendingForRun, type RunCopy } from "./copies.ts";
import { fitEdits, type FittedEdit } from "./fit.ts";
import { mergeThree, withChanges, type Hunk } from "./merge3.ts";

export function listPendingEdits(messages: ChatMessage[]): ProposedEdit[] {
  const out: ProposedEdit[] = [];
  for (const message of messages) {
    for (const edit of message.edits ?? []) {
      if (edit.status === "pending") out.push(edit);
    }
  }
  return out;
}

/** A staged edit that came back from a turn as it was sent. */
function sentBack(edit: ProposedEdit, sent: ProposedEdit[]): boolean {
  return sent.some((s) => s.id === edit.id && s.path === edit.path && s.newText === edit.newText);
}

/**
 * A follow-up reply's edits, minus those that came back as they were sent: a
 * follow-up turn is sent the staged edits and returns them. Each is on an earlier
 * reply, where it may have been applied or rejected since.
 */
export function withoutUnchanged(edits: ProposedEdit[], sent: ProposedEdit[]): ProposedEdit[] {
  return edits.filter((edit) => !sentBack(edit, sent));
}

/**
 * Names a reply's edits, so no two in a chat share an id: every turn numbers its
 * own from one, and a second change to a file came back under the id of the first,
 * decided long ago, so its Apply and Reject did nothing. An edit that was sent and
 * comes back unchanged keeps its id. Make one per turn: it gives an edit the same
 * name in every update of that turn.
 */
export function ownEditIds(
  turnId: string,
  sent: ProposedEdit[] = [],
): (edits: ProposedEdit[]) => ProposedEdit[] {
  const names = new Map<string, string>();
  return (edits) =>
    edits.map((edit) => {
      if (sentBack(edit, sent)) return edit;
      const id = names.get(edit.id) ?? `${turnId}_${names.size + 1}`;
      names.set(edit.id, id);
      return { ...edit, id };
    });
}

/**
 * The ids applying `edit` decides: its own, and those of the edits to the same
 * file that waited before it on its copy. Left waiting, an earlier one came back
 * once this was applied, and applying that took this one out again.
 */
export function settledBy(messages: ChatMessage[], edit: ProposedEdit): string[] {
  const waiting = listPendingEdits(messages).filter(
    (row) => row.path === edit.path && (row.copyId ?? null) === (edit.copyId ?? null),
  );
  const at = waiting.findIndex((row) => row.id === edit.id);
  return at < 0 ? [edit.id] : waiting.slice(0, at + 1).map((row) => row.id);
}

/**
 * Whether an edit leaves its file as `files` has it: a file that is not there removed, or the same text. That is
 * how a turn says that it took back a change that waits, such as a new file it then named otherwise.
 */
export function takesBack(edit: ProposedEdit, files: Record<string, string>): boolean {
  if (!Object.hasOwn(files, edit.path)) return Boolean(edit.deleted);
  return !edit.deleted && edit.newText === edit.oldText;
}

/** The messages in which these waiting edits, and those they were made on, are taken back: they wait no more. */
export function withoutTaken(
  messages: ChatMessage[],
  ids: string[],
): { id: string; edits: ProposedEdit[] }[] {
  const gone = new Set(
    listPendingEdits(messages).flatMap((edit) =>
      ids.includes(edit.id) ? settledBy(messages, edit) : [],
    ),
  );
  return messages.flatMap(({ id, edits }) =>
    edits?.some((edit) => gone.has(edit.id))
      ? {
          id,
          edits: edits.map((edit) =>
            gone.has(edit.id) ? { ...edit, status: "rejected" as const } : edit,
          ),
        }
      : [],
  );
}

type Chat = { messages: ChatMessage[]; files: Record<string, string> };

/**
 * An edit made apart from the chat. `given` is the change that waited for its file when that began: the edit holds it
 * too, as `changes` to `oldText`.
 */
export type ApartEdit = ProposedEdit & { given?: { id: string; changes: Hunk[] } };

/** Only what was done apart: the change it was given may be applied, rejected or changed again by now. */
function sinceGiven({ given, ...edit }: ApartEdit): ProposedEdit {
  return given ? { ...edit, oldText: withChanges(edit.oldText, given.changes) } : edit;
}

/** An edit on top of one that waits for its file, so it holds both. Null where both changed the same lines. */
function onTop(edit: ProposedEdit, under: ProposedEdit): ProposedEdit | null {
  const [both] = fitEdits([edit], under.deleted ? {} : { [under.path]: under.newText });
  return both!.clash ? null : { ...edit, oldText: under.oldText, newText: both!.newText };
}

/**
 * A change made apart from the chat (a finished job, a background run, a patch) as it goes beside what waits there. Of
 * the edits that wait for one file on a copy the last one counts, so it has to hold those before it. `copyId` is the
 * copy that waits, null when it has no id. Undefined: this change needs its own, since both changed the same lines,
 * more copies than one are open, or the one that is may be dropped for another answer to its task.
 */
export function besideWaiting(
  edits: ApartEdit[],
  { messages, files, copies }: Chat & { copies: RunCopy[] },
): { edits: ProposedEdit[]; copyId?: string | null } {
  const waiting = listPendingEdits(messages);
  const open = openCopyIds(waiting);
  const oneOfMany = copies.some((copy) => copy.task && open.includes(copy.id));
  if ((open.length < 2 && !oneOfMany) || edits.length === 0) {
    const made = new Map(waiting.map((edit) => [edit.path, edit]));
    const fitted = new Map(fitEdits(waiting, files).map((edit) => [edit.path, edit]));
    const joined = edits.map((apart) => {
      const edit = sinceGiven(apart);
      const [under, now] = [made.get(edit.path), fitted.get(edit.path)];
      if (!under || !now) return edit;
      // On the change as it was made, so what is asked about it stays asked. Or as it fits what was typed since: a job
      // may have gone on from that.
      return onTop(edit, under) ?? (now.clash ? null : onTop(edit, now));
    });
    if (joined.every((edit) => edit !== null)) return { edits: joined, copyId: open[0] ?? null };
  }
  // On a copy of its own it keeps the change it was given for as long as that waits: it was made on it.
  return {
    edits: edits.map((apart) => {
      const { given, ...whole } = apart;
      return waiting.some((edit) => edit.id === given?.id) ? whole : sinceGiven(apart);
    }),
  };
}

/** Where an edit goes: edits to the same file on another copy have nothing to do with it. */
const placeOf = (edit: ProposedEdit) => `${edit.copyId ?? ""}\n${edit.path}`;

/**
 * The messages after an undo, with what waits again fitted to the rest; `was` as things were before it.
 * Where one edit to a file was undone now and another waits longer already, the later one was made on top
 * of the other: it holds both from here on, from what the first was made on. And Apply gives for each file
 * what it would have given before the undo, whatever was typed right beside the change meanwhile.
 */
export function waitAgain(was: Chat, now: Chat): ChatMessage[] {
  const applied = new Set(
    was.messages.flatMap((m) => m.edits ?? []).flatMap((e) => (e.status === "applied" ? e.id : [])),
  );
  const undone = new Map<string, ProposedEdit>();
  const waiting = new Map<string, ProposedEdit>();
  const change = (messages: ChatMessage[], next: (edit: ProposedEdit) => ProposedEdit) =>
    messages.map((message) =>
      message.edits ? { ...message, edits: message.edits.map(next) } : message,
    );
  const messages = change(now.messages, (edit) => {
    if (edit.status !== "pending") return edit;
    const [same, other] = applied.has(edit.id) ? [undone, waiting] : [waiting, undone];
    same.set(placeOf(edit), edit);
    const under = other.get(placeOf(edit));
    const without = under && mergeThree(under.newText, edit.oldText, under.oldText);
    return without?.ok ? { ...edit, oldText: without.text } : edit;
  });

  const texts = new Map<string, Pick<ProposedEdit, "oldText" | "newText">>();
  for (const [place, { path }] of undone) {
    const at = (chat: ChatMessage[]) => listPendingEdits(chat).filter((e) => placeOf(e) === place);
    const [shown] = fitEdits(at(was.messages), was.files);
    const last = at(messages).at(-1)!;
    // Taken out by hand before, or not a text: the edit waits as it was made.
    if (was.files[path] === undefined || was.files[path] === now.files[path]) continue;
    if (shown ? shown.clash : last.deleted) continue;
    texts.set(last.id, {
      oldText: now.files[path] ?? "",
      newText: shown ? shown.newText : was.files[path],
    });
  }
  return change(messages, (edit) => ({ ...edit, ...texts.get(edit.id) }));
}

/** The review pass is done, whether or not it left a note. */
export function markReviewed(
  messages: ChatMessage[],
  ids: string[],
): Array<{ id: string; edits: ProposedEdit[] }> {
  const want = new Set(ids);
  const out: Array<{ id: string; edits: ProposedEdit[] }> = [];
  for (const message of messages) {
    if (!message.edits?.some((edit) => want.has(edit.id) && !edit.reviewed)) continue;
    out.push({
      id: message.id,
      edits: message.edits.map((edit) => (want.has(edit.id) ? { ...edit, reviewed: true } : edit)),
    });
  }
  return out;
}

export function pendingPathKey(
  messages: ChatMessage[],
  activeCopyId: string | null = null,
): string {
  const paths = new Set<string>();
  for (const edit of pendingForRun(listPendingEdits(messages), undefined, activeCopyId))
    paths.add(edit.path);
  return [...paths].sort().join("|");
}

/**
 * The edits the check strip is judging and Apply writes: one per path, on the
 * copy on screen, and on the files as they are now.
 */
export function editsUnderCheck({
  messages,
  activeCopyId,
  files,
}: {
  messages: ChatMessage[];
  activeCopyId: string | null;
  files: Record<string, string>;
}): FittedEdit[] {
  return fitEdits(pendingForRun(listPendingEdits(messages), undefined, activeCopyId), files);
}

export function attachNotesToPending(
  messages: ChatMessage[],
  incoming: ProposedEdit[],
): Array<{ id: string; edits: ProposedEdit[] }> {
  // Latest first: a file with more than one waiting edit shows the last, and that is the one reviewed.
  const byMessage = new Map<string, ProposedEdit[]>();
  for (const message of [...messages].reverse()) {
    if (message.edits?.length) {
      byMessage.set(
        message.id,
        message.edits.map((e) => ({ ...e, notes: [...(e.notes ?? [])] })),
      );
    }
  }
  const touched = new Set<string>();
  for (const inc of incoming) {
    if (!inc.notes?.length) continue;
    for (const [id, edits] of byMessage) {
      const idx = edits.findIndex(
        (e) =>
          e.path === inc.path &&
          e.status === "pending" &&
          (e.copyId ?? null) === (inc.copyId ?? null),
      );
      if (idx < 0) continue;
      const current = edits[idx]!;
      edits[idx] = { ...current, notes: [...(current.notes ?? []), ...inc.notes] };
      touched.add(id);
      break;
    }
  }
  return [...touched].map((id) => ({ id, edits: byMessage.get(id)! }));
}

export function hasCodeRange(
  selection: { empty?: boolean; text: string } | null | undefined,
): boolean {
  if (!selection || selection.empty) return false;
  return selection.text.trim().length > 0;
}

type SelectedText = { path: string; text: string; fromLine: number; toLine: number };

/** Whether a file has this text in these lines. The editor ends a line with `\n`, whatever the file does. */
export function hasTextAt(
  file: string | undefined,
  { text, fromLine, toLine }: Omit<SelectedText, "path">,
): boolean {
  const lines = file?.split(/\r\n?|\n/).slice(fromLine - 1, toLine);
  return lines !== undefined && `${lines.join("\n")}\n`.includes(text);
}

/**
 * What is selected, or the line the cursor is in, as long as the open file has it. The editor says
 * so when the person moves the cursor, and not when a file is opened or a change is applied: what it
 * said last can be about a file they left, or lines that are not there any more.
 */
export function selectionNow<T extends SelectedText>({
  selection,
  activePath,
  files,
}: {
  selection: T | null;
  activePath: string | null;
  files: Record<string, string>;
}): T | null {
  if (!selection || selection.path !== activePath) return null;
  return hasTextAt(files[selection.path], selection) ? selection : null;
}

/** A selection as an agent may have it: in a file with secrets, only where it is. */
export const forAgent = <T extends SelectedText>(selection: T | null): T | null =>
  selection && isSecretPath(selection.path) ? { ...selection, text: "" } : selection;

/**
 * What is selected, for a model. A password that is selected on its own does not look like one, so
 * it is hidden by where it stands in its file. What these lines of the file do not say is hidden as
 * any other text.
 */
export function shownSelection(file: string | undefined, selection: SelectedText): string {
  const { path, text, fromLine } = selection;
  if (file === undefined || !hasTextAt(file, selection)) return redactSecrets(text, path);
  const real = file.replace(/\r\n?/g, "\n");
  const hidden = hiddenIn(real, path);
  // Where the same text also stands there unhidden, it tells nothing new.
  if (hasTextAt(shownPart(real, hidden), selection)) return text;
  const above = real.split("\n", fromLine - 1).reduce((n, line) => n + line.length + 1, 0);
  const from = `${real}\n`.indexOf(text, above);
  // As in the copy an agent has: an inline edit looks for the selection there.
  return shownPart(real, onOneLine(hidden), { from, to: from + text.length });
}
