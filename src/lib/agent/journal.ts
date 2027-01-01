import { createHash } from "node:crypto";
import type { LoopHost, McpTools } from "./loop.ts";

/** What a run has finished so far, and where it saves what it finishes next. */
export type StepJournal = {
  /** Results by step name, from the servers that ran this job before. */
  saved: ReadonlyMap<string, unknown>;
  /** Must throw when the result was not saved: the run then stops instead of going on unrecorded. */
  save: (step: string, result: unknown) => Promise<void>;
};

/** A model reply's step name. Replies are strictly ordered, so their number is enough. */
export const MODEL_STEP = "model#";
const MEMORY_STEP = "memory";

/**
 * Whether every server that ran this job showed the model the same project memory.
 * Memory is read again each time, so a note that was deleted since stays deleted; a
 * receipt that names one selection is then only true if nothing changed in between.
 */
export async function sameMemory(journal: StepJournal, receipt: unknown): Promise<boolean> {
  const now = receipt ?? null;
  if (journal.saved.has(MEMORY_STEP))
    return JSON.stringify(journal.saved.get(MEMORY_STEP)) === JSON.stringify(now);
  await journal.save(MEMORY_STEP, now);
  return true;
}

/**
 * Lets another server carry on a run. Everything the loop asks of the outside is a
 * step: its result is saved before the loop acts on it, and a later attempt gets the
 * saved result instead of asking again. The loop itself only edits files in memory,
 * so playing the steps back brings it to where the last server stopped.
 *
 * Wrap this around the host last, outside spending, budget and retries: a step that
 * is played back costs nothing.
 */
export function journaledHost(host: LoopHost, journal: StepJournal): LoopHost {
  const unused = new Set(journal.saved.keys());
  unused.delete(MEMORY_STEP);
  const times = new Map<string, number>();
  const next = (name: string) => {
    const n = (times.get(name) ?? 0) + 1;
    times.set(name, n);
    return n;
  };
  async function step<T>(name: string, run: () => Promise<T>, replayed?: (result: T) => void) {
    if (unused.delete(name)) {
      const result = structuredClone(journal.saved.get(name)) as T;
      replayed?.(result);
      return result;
    }
    const result = await run();
    await journal.save(name, result);
    return result;
  }
  // Reads run side by side and can finish in any order: they are named by what they asked.
  const asked = (kind: string, ...what: string[]) => {
    const name = `${kind}:${createHash("sha256").update(JSON.stringify(what)).digest("hex").slice(0, 16)}`;
    return `${name}#${next(name)}`;
  };
  const model = () => {
    const name = `${MODEL_STEP}${next(MODEL_STEP)}`;
    // From the first new reply on, nothing older can still belong to this run.
    if (!unused.has(name)) unused.clear();
    return name;
  };

  const { runScript, webFetch, mcp } = host;
  return {
    ...host,
    replaying: () => unused.size > 0,
    complete: (...args) => step(model(), () => host.complete(...args)),
    completeStreaming: (cfg, messages, useTools, onText, signal, tools) =>
      step(
        model(),
        () => host.completeStreaming(cfg, messages, useTools, onText, signal, tools),
        (reply) => {
          if (reply.content) onText(reply.content);
        },
      ),
    ...(runScript
      ? {
          runScript: (...args: Parameters<typeof runScript>) =>
            step(
              asked(
                "run",
                args[2],
                ...(args[8] === "baseline"
                  ? [
                      "baseline",
                      JSON.stringify(
                        Object.entries(args[1]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
                      ),
                    ]
                  : []),
              ),
              () => runScript(...args),
            ),
        }
      : {}),
    ...(webFetch
      ? {
          webFetch: (...args: Parameters<typeof webFetch>) =>
            step(asked("web", args[0]), () => webFetch(...args)),
        }
      : {}),
    ...(mcp
      ? {
          mcp: async (userId: string | undefined, files: Record<string, string>) => {
            // The tool servers are only asked again if the run still needs them.
            let live: Promise<McpTools> | undefined;
            const connect = () => (live ??= mcp(userId, files));
            const listed = await step(asked("tools"), async () => {
              const { note, call } = await connect();
              return { note, callable: call !== null };
            });
            return {
              note: listed.note,
              call: listed.callable
                ? (server: string, tool: string, args: string) =>
                    step(asked("tool", server, tool, args), async () => {
                      const { call } = await connect();
                      return call
                        ? call(server, tool, args)
                        : { text: "The tool servers cannot be reached any more. Go on without." };
                    })
                : null,
            };
          },
        }
      : {}),
  };
}
