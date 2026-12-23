import type { LoopHost } from "./loop.ts";
import { ProviderRefusal } from "./provider-retry.ts";

/**
 * Says when a run has cost its owner something: the model answered, or was cut
 * off while it worked. Only the provider's own refusal is free, as for a
 * project's daily budget.
 */
export function spendingHost(host: LoopHost, spent: () => void): LoopHost {
  const counted = async <T>(send: Promise<T>): Promise<T> => {
    try {
      const reply = await send;
      spent();
      return reply;
    } catch (error) {
      if (!(error instanceof ProviderRefusal)) spent();
      throw error;
    }
  };
  return {
    ...host,
    complete: (...args) => counted(host.complete(...args)),
    completeStreaming: (...args) => counted(host.completeStreaming(...args)),
  };
}
