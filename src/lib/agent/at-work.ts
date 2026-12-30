import { flushWorkspacePersist, knowOtherTab, useWorkspace } from "../workspace/store.ts";
import { workOnCopy } from "../workspace/copies.ts";
import type { ChatMessage, ProposedEdit, RetrySend } from "../workspace/types.ts";
import { closedLine } from "./send-error.ts";

/**
 * Which tab works on an answer. Only that tab hears the agent, so when it is reloaded or closed the
 * answer never comes. It holds a browser lock while it works, and the browser lets go of it with the
 * page: that is how the page that comes after it, or another tab, knows.
 */
const own = new Map<string, { letGo: () => void; leaving?: ReturnType<typeof setTimeout> }>();
const watched = new Set<string>();

/** What a tab saved last may still be on its way to the others when it lets go. */
const ARRIVES_MS = 150;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const lockOf = (id: string) => `aperture-answer-${id}`;
const answer = (id: string) => useWorkspace.getState().messages.find((m) => m.id === id);

/** A page that is reloaded or closed drops its requests first, which looks like a lost connection. */
let leaving = false;
globalThis.window?.addEventListener("pagehide", () => (leaving = true));
globalThis.window?.addEventListener("pageshow", () => (leaving = false));

/** Saved before answers were marked: it has a status and not a word. */
const leftBlank = (m: ChatMessage) =>
  m.role === "assistant" && m.status !== undefined && !m.content.trim() && !m.plan?.length;

export const workingHere = (id: string) => own.has(id);

/** Whether another tab has the agent at work on the change these waiting edits are of. */
export const workedOnElsewhere = (messages: ChatMessage[], edits: ProposedEdit[]) =>
  workOnCopy(messages, edits).some((m) => !workingHere(m.id));

/** A failed turn keeps whatever already arrived, then says why it stopped, and offers Retry when it can. */
export function keepReply(id: string, why: string, retry: RetrySend | undefined) {
  const partial = answer(id)?.content ?? "";
  if (leaving) why = closedLine(Boolean(retry));
  useWorkspace.getState().patchMessage(id, {
    content: partial.trim() ? `${partial}\n\n${why}` : why,
    status: undefined,
    atWork: undefined,
    failed: true,
    ...(retry ? { retry } : {}),
  });
}

/** This tab works on the answer until `finish`. `marks` go on the answer, so that every tab knows. */
export function workOn(id: string, retry?: RetrySend) {
  const locks = globalThis.navigator?.locks;
  const before = own.get(id);
  // Taken up again, for a test run it asked for, before anybody else could have the lock.
  clearTimeout(before?.leaving);
  if (!before) {
    let letGo = () => {};
    const over = new Promise<void>((resolve) => (letGo = resolve));
    own.set(id, { letGo });
    void locks?.request(lockOf(id), () => over).catch(() => undefined);
  }
  // Without locks nobody could tell that the work is over.
  const marks: Partial<ChatMessage> = locks ? { atWork: true, ...(retry && { retry }) } : {};
  const finish = () => {
    const now = answer(id);
    if (now?.atWork)
      useWorkspace.getState().patchMessage(id, {
        atWork: undefined,
        status: undefined,
        ...(now.failed ? {} : { retry: undefined }),
      });
    flushWorkspacePersist();
    const mine = own.get(id);
    if (!mine) return;
    mine.leaving = setTimeout(() => {
      own.delete(id);
      mine.letGo();
    }, ARRIVES_MS);
  };
  return { marks, finish };
}

/** Says of each answer that nobody works on any more that it was cut off, as soon as that is so. */
export function followAnswers(messages: ChatMessage[]) {
  const locks = globalThis.navigator?.locks;
  if (!locks) return;
  for (const message of messages) {
    const { id } = message;
    if (!(message.atWork || leftBlank(message)) || own.has(id) || watched.has(id)) continue;
    watched.add(id);
    const cutOff = async () => {
      await wait(ARRIVES_MS);
      // Takes in what that tab saved last.
      knowOtherTab();
      const now = answer(id);
      if (!now || own.has(id) || !(now.atWork || leftBlank(now))) return;
      keepReply(id, closedLine(Boolean(now.retry)), now.retry);
      flushWorkspacePersist();
    };
    void locks
      .request(lockOf(id), cutOff)
      .catch(() => undefined)
      .finally(() => watched.delete(id));
  }
}
