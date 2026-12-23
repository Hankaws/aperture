import type { LoopHost } from "./loop.ts";
import { nextFor } from "./provider-failure.ts";

/**
 * Says when a run has cost its owner something: the model answered, or was cut
 * off while it worked. What the provider cannot charge for is free, as for a
 * project's daily budget.
 */
export function spendingHost(host: LoopHost, spent: () => void): LoopHost {
  const counted = async <T>(send: Promise<T>): Promise<T> => {
    try {
      const reply = await send;
      spent();
      return reply;
    } catch (error) {
      if (nextFor(error).billed) spent();
      throw error;
    }
  };
  return {
    ...host,
    complete: (...args) => counted(host.complete(...args)),
    completeStreaming: (...args) => counted(host.completeStreaming(...args)),
  };
}
