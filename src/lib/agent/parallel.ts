export function isReadTool(name: string): boolean {
  return (
    name === "semantic_search" ||
    name === "grep" ||
    name === "read_file" ||
    name === "list_dir" ||
    name === "read_output"
  );
}

export type ParsedCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
};

export function parseCall(call: {
  id: string;
  function: { name: string; arguments: string };
}): ParsedCall {
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
  } catch {
    args = {};
  }
  return { id: call.id, name: call.function.name, args };
}

/** The most calls one reply may make. An agent gets fewer files, so it can still read them all at once. */
export const MAX_CALLS = 200;

/** Consecutive read-only tools share a batch; mutating tools stay ordered. */
export function partitionCalls(calls: ParsedCall[]): ParsedCall[][] {
  const batches: ParsedCall[][] = [];
  for (const call of calls) {
    const last = batches[batches.length - 1];
    if (last && last.every((c) => isReadTool(c.name)) && isReadTool(call.name)) {
      last.push(call);
      continue;
    }
    batches.push([call]);
  }
  return batches;
}

/**
 * Lets everybody else who waits for this process have a turn: a longer one after work that held
 * them up for `ms`. In a browser, which has no `setImmediate`, there is nobody else.
 */
function othersNext(ms: number): Promise<void> {
  if (typeof setImmediate !== "function") return Promise.resolve();
  const pause = Math.min(ms / 10, 100);
  return new Promise((resolve) => {
    if (pause < 1) setImmediate(resolve);
    else setTimeout(resolve, pause);
  });
}

/**
 * What `run` gives for each call of a batch, in order, or null once `stopped` says so. After each
 * call others have a turn: a reply with many calls must not hold up a server. Calls that wait for
 * something themselves, as for a web page, still run side by side.
 */
export async function runBatch<T>(
  batch: ParsedCall[],
  run: (call: ParsedCall) => Promise<T>,
  stopped: () => boolean,
): Promise<T[] | null> {
  const running: Array<Promise<T>> = [];
  let since = performance.now();
  for (const call of batch) {
    if (running.length > 0) await othersNext(performance.now() - since);
    if (stopped()) return null;
    since = performance.now();
    const one = run(call);
    // `Promise.all` says so below, once every call has started.
    one.catch(() => {});
    running.push(one);
  }
  const outcomes = await Promise.all(running);
  await othersNext(performance.now() - since);
  return outcomes;
}
