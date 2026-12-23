/**
 * A routine said in the person's words, instead of a task to code.
 * "Look this over every morning" is the standing look-over.
 * "Tell me when #12 is green" waits, then posts once.
 */

export type Routine = { kind: "morning" } | { kind: "green"; number: number };

const MORNING =
  /^(?:please\s+)?(?:look(?:\s+(?:this\s+over|over\s+this|the\s+repository\s+over))?|(?:a\s+)?look-over)(?:\s+every\s+morning|\s+each\s+morning|\s+daily|\s+every\s+day)[.!?]?\s*$/i;

const MORNING_FIRST =
  /^(?:every\s+morning|each\s+morning|daily|every\s+day),?\s+(?:please\s+)?(?:look(?:\s+(?:this\s+over|over\s+this))?|(?:a\s+)?look-over)[.!?]?\s*$/i;

const GREEN =
  /^(?:please\s+)?(?:tell me when|let me know when|ping me when)\s+#?(\d+)\s+is\s+green[.!?]?\s*$/i;

/** The first line, when it is a routine. A sentence that asks for work is not one. */
export function routineOf(task: string): Routine | null {
  const line = task.trim().split("\n")[0]!.trim();
  if (MORNING.test(line) || MORNING_FIRST.test(line)) return { kind: "morning" };
  const green = GREEN.exec(line);
  if (!green) return null;
  const number = Number(green[1]);
  return Number.isSafeInteger(number) && number > 0 ? { kind: "green", number } : null;
}

/** Hidden mark on the pull request. The done mark is checked first: it contains the open one. */
export function watchMarker(number: number, done = false): string {
  return `<!-- aperture-watch ${number}${done ? " done" : ""} -->`;
}

export function watchState(body: string, number: number): "open" | "done" | null {
  if (body.includes(watchMarker(number, true))) return "done";
  if (body.includes(watchMarker(number))) return "open";
  return null;
}

/** The comment still waiting to say the pull request is green, if there is one. */
export function openWatch(comments: Array<{ id: number; body: string }>, number: number): number | null {
  const found = comments.find((c) => watchState(c.body, number) === "open");
  return found ? found.id : null;
}
