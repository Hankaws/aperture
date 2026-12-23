import { MIN_STEP_MS } from "./turn-budget.ts";

// Only created for an HTTP refusal before the provider response is streamed.
export class ProviderRefusal extends Error {
  readonly status: number;
  readonly retryAfter: string | null;
  constructor(message: string, response: Response) {
    super(message);
    this.status = response.status;
    this.retryAfter = response.headers.get("retry-after");
  }
}

export function retryDelay(
  error: unknown,
  attempt: number,
  now: number,
  deadline: number,
  jitter = Math.random(),
) {
  if (
    !(error instanceof ProviderRefusal) ||
    ![429, 503, 529].includes(error.status) ||
    attempt >= 2
  )
    return null;
  const header = error.retryAfter?.trim();
  let minimum = 0;
  if (header) {
    minimum = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
    if (!Number.isFinite(minimum)) return null;
  }
  const delay = Math.max(minimum, 1000 * 2 ** attempt) + Math.floor(jitter * 250);
  return now + delay + MIN_STEP_MS <= deadline ? delay : null;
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
  deadline: number,
  signal?: AbortSignal,
  notify?: (message: string) => void,
  sleep = wait,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      return await operation();
    } catch (error) {
      const delay = retryDelay(error, attempt, Date.now(), deadline);
      if (delay === null) throw error;
      notify?.(
        `Model temporarily unavailable. Retry ${attempt + 1} of 2 in ${Math.ceil(delay / 1000)}s.`,
      );
      await sleep(delay, signal);
      signal?.throwIfAborted();
      if (Date.now() + MIN_STEP_MS > deadline) throw error;
    }
  }
}
