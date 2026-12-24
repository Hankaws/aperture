/**
 * Time limits for work whose length depends on what somebody else wrote: a pattern a project brings
 * with it, a file for TypeScript to read. It gets a stretch of time and is stopped at its end.
 *
 * Only Node can stop work halfway. In a browser, where it is the person's own tab, it goes on to its
 * end.
 */

export type Stretch = { until: number };

export function stretch(ms: number): Stretch {
  return { until: performance.now() + ms };
}

export function timeLeft(time: Stretch): number {
  return time.until - performance.now();
}

let stops = 0;

/**
 * How often work was stopped halfway so far. What it was writing to may be half done, so whoever
 * keeps something from one piece of work to the next can tell by this when to look at it.
 */
export function stopCount(): number {
  return stops;
}

type Limited = (run: () => unknown, ms: number) => { value: unknown } | null;

let inNode: Limited | null | undefined;

function nodeLimit(): Limited | null {
  // Not an import: this file is in the browser's bundle too.
  const vm = globalThis.process?.getBuiltinModule?.("node:vm");
  if (!vm) return null;
  const room = vm.createContext(Object.create(null) as Record<string, unknown>);
  const script = new vm.Script("run()");
  return (run, ms) => {
    room.run = run;
    try {
      return { value: script.runInContext(room, { timeout: Math.ceil(ms) }) as unknown };
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== "ERR_SCRIPT_EXECUTION_TIMEOUT")
        throw error;
      stops += 1;
      return null;
    } finally {
      room.run = null;
    }
  };
}

/**
 * What `run` gives, or null when that took longer than there was time. `run` must not wait for
 * anything. One limit can stand inside another: the one that ends first counts.
 */
export function within<T>(time: Stretch, run: () => T): { value: T } | null {
  const ms = timeLeft(time);
  if (ms <= 0) return null;
  if (inNode === undefined) inNode = nodeLimit();
  if (!inNode) return { value: run() };
  const result = inNode(run, ms) as { value: T } | null;
  // The VM timer can fire just before performance.now() reaches the deadline.
  // Once it interrupts work, nothing else may start on the same stretch.
  if (result === null) time.until = Math.min(time.until, performance.now());
  return result;
}
