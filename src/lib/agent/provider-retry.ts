import type { LoopHost } from "./loop.ts";
import { nextFor, ProviderFailure, ProviderRefusal } from "./provider-failure.ts";
import { MIN_STEP_MS, StepTimeExpired } from "./turn-budget.ts";

/** The longest wait for a run without a deadline, which is one in the person's browser. */
const LONGEST_WAIT_MS = 60_000;

export function retryDelay(
  error: unknown,
  attempt: number,
  now: number,
  deadline: number | null,
  jitter = Math.random(),
) {
  if (!nextFor(error).again || attempt >= 2) return null;
  const header = error instanceof ProviderRefusal ? error.retryAfter?.trim() : null;
  let minimum = 0;
  if (header) {
    // Whole seconds, by the standard. Some servers send a fraction.
    minimum = /^\d+(\.\d+)?$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
    if (!Number.isFinite(minimum)) return null;
  }
  const delay = Math.max(minimum, 1000 * 2 ** attempt) + Math.floor(jitter * 250);
  const longest = deadline === null ? LONGEST_WAIT_MS : deadline - now - MIN_STEP_MS;
  return delay <= longest ? delay : null;
}

function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    function stop() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    signal?.addEventListener("abort", stop, { once: true });
  });
}

export async function withProviderRetry<T>(
  operation: () => Promise<T>,
  deadline: number | null,
  signal?: AbortSignal,
  notify?: (message: string) => void,
  sleep = wait,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      const result = await operation();
      signal?.throwIfAborted();
      return result;
    } catch (error) {
      signal?.throwIfAborted();
      const delay = retryDelay(error, attempt, Date.now(), deadline);
      if (delay === null) throw error;
      notify?.(
        `Model temporarily unavailable. Retry ${attempt + 1} of 2 in ${Math.ceil(delay / 1000)}s.`,
      );
      await sleep(delay, signal);
      signal?.throwIfAborted();
      if (deadline !== null && Date.now() + MIN_STEP_MS > deadline) throw error;
    }
  }
}

/** Every run's model calls: on the server with or without a saved project, and in the browser. */
export function retryingHost(
  host: LoopHost,
  deadline: number | null,
  notify?: (message: string) => void,
  sleep: (ms: number, signal?: AbortSignal) => Promise<void> = wait,
): LoopHost {
  return {
    ...host,
    complete: (...args) =>
      withProviderRetry(() => host.complete(...args), deadline, args[3], notify, sleep),
    completeStreaming: (cfg, messages, useTools, onText, signal, tools) => {
      return withProviderRetry(
        async () => {
          let active = true;
          let started = false;
          const parts: string[] = [];
          const emit = (delta: string) => {
            if (!active || signal?.aborted) return;
            if (delta) {
              started = true;
              parts.push(delta);
            }
            onText(delta);
          };
          try {
            return await host.completeStreaming(cfg, messages, useTools, emit, signal, tools);
          } catch (error) {
            const next = nextFor(error);
            // A second model would start over. The same model may continue once.
            if (!(started && next.again)) {
              if (started && next.second) {
                throw new ProviderFailure(
                  "broken",
                  "The model stopped responding mid-answer.",
                  error,
                );
              }
              throw error;
            }
            active = false;
            const partial = parts.join("");
            const delay = retryDelay(error, 0, Date.now(), deadline);
            if (delay === null) {
              throw new ProviderFailure(
                "broken",
                "The model stopped responding mid-answer.",
                error,
              );
            }
            notify?.("The model stopped. Continuing from what it already said.");
            await sleep(delay, signal);
            signal?.throwIfAborted();
            if (deadline !== null && Date.now() + MIN_STEP_MS > deadline) {
              throw new StepTimeExpired();
            }
            // A provider may repeat the original text across several chunks.
            // Hold only a matching prefix until it either diverges or repeats in full.
            let pending = "";
            let checking = true;
            let open = true;
            const resume = (delta: string) => {
              if (!open || signal?.aborted) return;
              if (!checking) return onText(delta);
              pending += delta;
              if (pending.length < partial.length && partial.startsWith(pending)) return;
              checking = false;
              const fresh = pending.startsWith(partial) ? pending.slice(partial.length) : pending;
              pending = "";
              if (fresh) onText(fresh);
            };
            let rest;
            try {
              rest = await host.completeStreaming(
                cfg,
                [
                  ...messages,
                  { role: "assistant", content: partial, spec: true },
                  {
                    role: "user",
                    content: "Continue from there. Do not repeat what you already said.",
                    spec: true,
                  },
                ],
                useTools,
                resume,
                signal,
                tools,
              );
            } catch (again) {
              throw new ProviderFailure(
                "broken",
                "The model stopped responding mid-answer.",
                again,
              );
            } finally {
              open = false;
            }
            if (pending && !signal?.aborted) onText(pending);
            const added = rest.content.startsWith(partial)
              ? rest.content.slice(partial.length)
              : rest.content;
            return { ...rest, content: partial + added };
          } finally {
            active = false;
          }
        },
        deadline,
        signal,
        notify,
        sleep,
      );
    },
  };
}
