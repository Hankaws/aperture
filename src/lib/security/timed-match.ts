/**
 * Regular expressions that a project brings with it: a check in `.aperture/checks.json`, a Jest
 * `testRegex`. How long one takes depends on how it is written, and on a server nothing else
 * happens until it is done, so all of them together get a stretch of time and are stopped at its
 * end.
 *
 * Only Node can stop a pattern halfway. In a browser, where it is the person's own tab, the time
 * is looked at between two texts.
 */

export type Stretch = { until: number };

export function stretch(ms: number): Stretch {
  return { until: performance.now() + ms };
}

export function timeLeft(time: Stretch): number {
  return time.until - performance.now();
}

type Run = (pattern: RegExp, texts: readonly string[], ms: number) => boolean[] | null;

let inNode: Run | null | undefined;

function nodeRun(): Run | null {
  // Not an import: this file is in the browser's bundle too.
  const vm = globalThis.process?.getBuiltinModule?.("node:vm");
  if (!vm) return null;
  const room = vm.createContext(Object.create(null) as Record<string, unknown>);
  const script = new vm.Script(
    "((pattern, texts) => texts.map((text) => pattern.test(text)))(pattern, texts)",
  );
  return (pattern, texts, ms) => {
    Object.assign(room, { pattern, texts });
    try {
      return script.runInContext(room, { timeout: Math.ceil(ms) }) as boolean[];
    } catch {
      // Out of time, or a pattern the engine gives up on.
      return null;
    } finally {
      Object.assign(room, { pattern: null, texts: null });
    }
  };
}

/** For each text whether `pattern` matches it, or null when that took longer than there was time. */
export function matchEach(
  pattern: RegExp,
  texts: readonly string[],
  time: Stretch,
): boolean[] | null {
  if (texts.length === 0) return [];
  const ms = timeLeft(time);
  if (ms <= 0) return null;
  if (inNode === undefined) inNode = nodeRun();
  if (inNode) return inNode(pattern, texts, ms);
  const out: boolean[] = [];
  for (const text of texts) {
    if (timeLeft(time) <= 0) return null;
    out.push(pattern.test(text));
  }
  return out;
}
