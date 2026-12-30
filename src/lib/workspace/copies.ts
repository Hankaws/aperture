/**
 * Two composer runs do not share one pending change.
 *
 * A follow-up (Iterate, a check repair, a review) stays on the run it answers.
 * A new plan or build, started while another run still has unapplied edits,
 * gets its own copy. Applying one copy leaves the others waiting, and drops
 * only those it takes the place of (`keepSet`).
 */
import { groupRuns, requestsOf, type BoardRun } from "./board.ts";
import { fitEdits } from "./fit.ts";
import { LESSONS_PATH } from "./lessons.ts";
import type { ChatMessage, ProposedEdit } from "./types";

export type RunCopy = {
  id: string;
  label: string;
  createdAt: number;
  /** The same on copies that answer one task, as the attempts of a Best of 3 do: only one of them is kept. */
  task?: string;
};

/** The chat with what waits in it, and the files as they are now. */
type Chat = {
  messages: ChatMessage[];
  copies: RunCopy[];
  activeCopyId: string | null;
  files: Record<string, string>;
};

const LABEL_MAX = 42;

export function copyLabel(instruction: string): string {
  const text = instruction.replace(/\s+/g, " ").trim();
  if (!text) return "Composer";
  return text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX - 1)}…` : text;
}

/**
 * A new composer run needs its own copy when another run still has unapplied
 * edits. Iterate, repairs, and reviews pass `followUp` and stay on that run.
 */
export function shouldForkRun(pendingCount: number, followUp: boolean): boolean {
  return !followUp && pendingCount > 0;
}

export function openCopyIds(
  edits: Array<Pick<ProposedEdit, "status" | "copyId">>,
): Array<string | null> {
  const ids: Array<string | null> = [];
  for (const edit of edits) {
    if (edit.status !== "pending") continue;
    const id = edit.copyId ?? null;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** The copy the review strip is showing. One open copy needs no choice. */
export function activeCopyOf(ids: Array<string | null>, active: string | null): string | null {
  if (ids.length === 0) return active;
  if (ids.length === 1) return ids[0]!;
  if (ids.includes(active)) return active;
  return ids[ids.length - 1]!;
}

/**
 * The copy a follow-up stays on: that of the edits it was sent with, else the one
 * on screen. Without it the follow-up's change is on no copy: it is not shown
 * with what it follows up on, nor applied with it.
 */
export function copyForFollowUp(
  sent: Array<Pick<ProposedEdit, "status" | "copyId">> | undefined,
  pending: Array<Pick<ProposedEdit, "status" | "copyId">>,
  activeCopyId: string | null,
): string | undefined {
  const ids = openCopyIds(sent?.length ? sent : pending);
  return ids.length ? (activeCopyOf(ids, activeCopyId) ?? undefined) : undefined;
}

/** The answers the agent is still at work on, in any tab, for the copy these edits are of. */
export function workOnCopy<M extends Pick<ChatMessage, "atWork" | "copyId">>(
  messages: M[],
  edits: Array<Pick<ProposedEdit, "copyId">>,
): M[] {
  const [first] = edits;
  return first ? messages.filter((m) => m.atWork && m.copyId === first.copyId) : [];
}

/** Pending edits the run, the editor, and the checks should see. */
export function pendingForRun<T extends Pick<ProposedEdit, "status" | "copyId">>(
  edits: T[],
  copyId: string | undefined,
  activeCopyId: string | null,
): T[] {
  const pending = edits.filter((edit) => edit.status === "pending");
  if (copyId) return pending.filter((edit) => edit.copyId === copyId);
  const ids = openCopyIds(pending);
  if (ids.length < 2) return pending;
  const active = activeCopyOf(ids, activeCopyId);
  return pending.filter((edit) => (edit.copyId ?? null) === active);
}

/** The app writes the lessons itself, beside a change: they are no change to choose. */
const isChange = (edit: ProposedEdit) => edit.path !== LESSONS_PATH;

/** Whether a waiting edit still has something to put in its file, without taking out what is there. */
function goesIn(edit: ProposedEdit, files: Record<string, string>): boolean {
  const there = Object.hasOwn(files, edit.path);
  return fitEdits([edit], files).every(({ clash, deleted, oldText, newText }) => {
    if (clash) return clash.mine !== null;
    return deleted ? there : !there || newText !== oldText;
  });
}

/**
 * Applying the copy on screen: its edits, and the copies that go with that, since it takes their place. Another answer
 * to the same task goes, and so does a change that could go in before and has nothing left to put in beside this one.
 * Every other copy goes on waiting: about lines that both changed the person is asked there.
 */
export function keepSet({ messages, copies, activeCopyId, files }: Chat): {
  shown: string | null;
  apply: ProposedEdit[];
  drops: Array<{ id: string | null; sameTask: boolean }>;
  rejectIds: string[];
} {
  const pending = messages
    .flatMap((message) => message.edits ?? [])
    .filter((edit) => edit.status === "pending");
  const ids = openCopyIds(pending);
  const apply = pendingForRun(pending, undefined, activeCopyId);
  const shown = activeCopyOf(ids, activeCopyId);
  if (ids.length < 2 || !apply.some(isChange)) return { shown, apply, drops: [], rejectIds: [] };

  const on = (id: string | null) => pending.filter((edit) => (edit.copyId ?? null) === id);
  const taskOf = (id: string | null) => copies.find((copy) => copy.id === id)?.task;
  const kept = new Map(fitEdits(apply, files).map((edit) => [edit.path, edit]));
  const takesPlaceOf = (edits: ProposedEdit[]) => {
    // The last edit to a file holds those before it.
    const last = [...new Map(edits.map((edit) => [edit.path, edit])).values()];
    const could = last.filter((edit) => isChange(edit) && goesIn(edit, files));
    return (
      could.length > 0 &&
      could.every((edit) => {
        const by = kept.get(edit.path);
        return by && !goesIn(edit, by.deleted ? {} : { [by.path]: by.newText });
      })
    );
  };
  const drops = ids.flatMap((id) => {
    if (id === shown) return [];
    const sameTask = taskOf(id) !== undefined && taskOf(id) === taskOf(shown);
    return sameTask || takesPlaceOf(on(id)) ? [{ id, sameTask }] : [];
  });
  const rejectIds = drops.flatMap(({ id }) => on(id).map((edit) => edit.id));
  return { shown, apply, drops, rejectIds };
}

/** The requests whose change waits on a copy, oldest first, for each run that has any there. */
function tasksOn(messages: ChatMessage[], id: string | null): string[][] {
  return groupRuns(messages)
    .map((run) =>
      requestsOf(run.messages, (edit) => edit.status === "pending" && (edit.copyId ?? null) === id),
    )
    .filter((requests) => requests.length > 0);
}

/** Whether applying a copy is about one run and no other: none has a change on it too, and none is dropped. */
export function appliesAlone(chat: Chat, id: string | null): boolean {
  if (tasksOn(chat.messages, id).length !== 1) return false;
  return keepSet({ ...chat, activeCopyId: id }).drops.length === 0;
}

/** A name that is taken gets a number. */
function freeName(name: string, taken: readonly string[]): string {
  let free = name;
  for (let n = 2; taken.includes(free); n += 1) free = `${name} (${n})`;
  return free;
}

/**
 * The copies as they are called now. One is named after the request that opened it. When nothing of
 * that request waits any more and a later one's change does, it is named after the later one.
 */
export function namedCopies({ messages, copies }: Pick<Chat, "messages" | "copies">): RunCopy[] {
  const open = openCopyIds(messages.flatMap((message) => message.edits ?? []));
  const outlived = (copy: RunCopy) => {
    if (!open.includes(copy.id)) return false;
    const names = [copy.label, copy.label.replace(/ \(\d+\)$/, "")];
    const isNamed = (request: string) => names.includes(copyLabel(request));
    const had = groupRuns(messages).flatMap((run) =>
      requestsOf(run.messages, (edit) => edit.copyId === copy.id),
    );
    // A label no request has, as that of one of several answers, stays.
    return had.some(isNamed) && !tasksOn(messages, copy.id).flat().some(isNamed);
  };
  const old = new Set(copies.filter(outlived));
  const taken = copies
    .filter((copy) => open.includes(copy.id) && !old.has(copy))
    .map((c) => c.label);
  return copies.map((copy) => {
    if (!old.has(copy)) return copy;
    const label = freeName(labelOf(messages, copy.id), taken);
    taken.push(label);
    return { ...copy, label };
  });
}

/** The label of a new copy. The same task can be sent twice: a number tells it from an open copy that is called so. */
export function newLabel(task: string, chat: Pick<Chat, "messages" | "copies">) {
  const open = openCopyIds(chat.messages.flatMap((message) => message.edits ?? []));
  const taken = namedCopies(chat).filter((copy) => open.includes(copy.id));
  return freeName(
    copyLabel(task),
    taken.map((copy) => copy.label),
  );
}

/** The label of a copy that has none yet: the first of the tasks whose change waits on it. */
export function labelOf(messages: ChatMessage[], id: string | null): string {
  return copyLabel(tasksOn(messages, id)[0]?.[0] ?? "");
}

const withMore = (name: string, more: number) => (more > 0 ? `${name} + ${more} more` : name);

/** What a copy is called on screen: its label, and how many other requests have a change on it. */
export function copyName(chat: Pick<Chat, "messages" | "copies">, id: string | null) {
  const { messages } = chat;
  const label = namedCopies(chat).find((copy) => copy.id === id)?.label ?? labelOf(messages, id);
  return withMore(label, tasksOn(messages, id).flat().length - 1);
}

/**
 * What to call each run in a list of them, by its id: as the review strip calls its copy, when it has that
 * to itself (`copies` as `namedCopies` has them). A name that is taken gets a number, the oldest run goes first.
 */
export function runNames(
  runs: Array<Pick<BoardRun, "id" | "title" | "more" | "startedAt" | "copyId">>,
  copies: Array<Pick<RunCopy, "id" | "label">>,
): Map<string, string> {
  const names = new Map<string, string>();
  for (const run of [...runs].sort((a, b) => a.startedAt - b.startedAt)) {
    const alone = !runs.some((other) => other !== run && other.copyId === run.copyId);
    const label =
      (alone && copies.find((copy) => copy.id === run.copyId)?.label) || copyLabel(run.title);
    names.set(run.id, freeName(label, [...names.values()]));
  }
  return new Map(runs.map((run) => [run.id, withMore(names.get(run.id)!, run.more)]));
}

/** “A”, “A” and “B”, or “A”, “B” and 2 more. */
export function copyNames(chat: Pick<Chat, "messages" | "copies">, ids: Array<string | null>) {
  const names = ids.map((id) => `“${copyName(chat, id)}”`);
  const said = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : (said[0] ?? "");
}

/** What applying the copy on screen drops, in words. Null when it drops nothing. */
export function dropNote(chat: Chat): string | null {
  const { drops } = keepSet(chat);
  const [only, ...more] = drops;
  if (!only) return null;
  const names = copyNames(
    chat,
    drops.map((drop) => drop.id),
  );
  if (more.length > 0) return `Drops ${names}`;
  return `Drops ${names}, ${only.sameTask ? "another answer to this task" : "which changes the same lines"}`;
}

/** The copies worth saving: every one whose change waits, and the newest others, for an Undo. */
export function copiesToKeep(copies: RunCopy[], messages: ChatMessage[]): RunCopy[] {
  const open = openCopyIds(messages.flatMap((message) => message.edits ?? []));
  return copies.filter((copy, at) => at >= copies.length - 6 || open.includes(copy.id));
}
