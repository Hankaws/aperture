import { NO_IMAGES_ERROR } from "./images.ts";
import type { LoopHost } from "./loop.ts";

/** The provider turned the call away (its HTTP status is on the error), or it was never sent. */
function costNothing(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    typeof (error as Error & { status?: unknown }).status === "number" ||
    error.message === NO_IMAGES_ERROR
  );
}

/**
 * Says when a run has cost its owner something: the model answered, or was cut
 * off while it worked. Only a refusal is free.
 */
export function spendingHost(host: LoopHost, spent: () => void): LoopHost {
  const counted = async <T>(send: Promise<T>): Promise<T> => {
    try {
      const reply = await send;
      spent();
      return reply;
    } catch (error) {
      if (!costNothing(error)) spent();
      throw error;
    }
  };
  return {
    ...host,
    complete: (...args) => counted(host.complete(...args)),
    completeStreaming: (...args) => counted(host.completeStreaming(...args)),
  };
}
