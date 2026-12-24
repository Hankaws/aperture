import type { TaskResult } from "./drive.ts";

/** What a scripted run is held to, by task. Time is left out: it says more about the machine. */
export type Baseline = Record<
  string,
  Pick<TaskResult, "finished" | "modelCalls" | "retries" | "inputTokens">
>;

/** How much more all the prompts together may hold before it counts as a drop. */
export const INPUT_SLACK = 1.1;

export const baselineOf = (results: TaskResult[]): Baseline =>
  Object.fromEntries(
    results.map(({ id, finished, modelCalls, retries, inputTokens }) => [
      id,
      { finished, modelCalls, retries, inputTokens },
    ]),
  );

/** What got worse, one line each. */
export function drops(results: TaskResult[], baseline: Baseline): string[] {
  const now = baselineOf(results);
  const lines: string[] = [];
  let input = 0;
  let allowed = 0;
  for (const [id, was] of Object.entries(baseline)) {
    const is = now[id];
    if (!is) {
      lines.push(`${id}: no longer in the benchmark`);
      continue;
    }
    if (was.finished && !is.finished) lines.push(`${id}: no longer finishes`);
    if (is.modelCalls > was.modelCalls)
      lines.push(`${id}: ${is.modelCalls} model calls, was ${was.modelCalls}`);
    input += is.inputTokens;
    allowed += was.inputTokens;
  }
  for (const id of Object.keys(now)) if (!baseline[id]) lines.push(`${id}: has no baseline yet`);
  if (input > allowed * INPUT_SLACK)
    lines.push(`Prompts: about ${input} tokens in all, was ${allowed}`);
  return lines;
}
