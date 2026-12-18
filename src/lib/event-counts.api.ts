import { createServerFn } from "@tanstack/react-start";
import { dayOf, isCountEvent, type CountEvent } from "./event-counts";

/**
 * Add one to today's count of `event`. Nothing about who sent it is read or kept, and nothing is
 * answered: a count that cannot be kept (no database, the shared limit reached) is dropped.
 */
export const countEvent = createServerFn({ method: "POST" })
  .validator((data: unknown): { event: CountEvent } | null => {
    const event = (data as { event?: unknown } | null)?.event;
    return isCountEvent(event) ? { event } : null;
  })
  .handler(async ({ data }): Promise<void> => {
    if (!data) return;
    try {
      const { overLimit } = await import("./security/rate-limit");
      // One limit for everyone together, so no address is ever used as a key.
      if (await overLimit("count", "everyone")) return;
      const { getSql } = await import("./db");
      const sql = await getSql();
      await sql`
        insert into event_counts (day, event, n) values (${dayOf(Date.now())}, ${data.event}, 1)
        on conflict (day, event) do update set n = event_counts.n + 1`;
    } catch (error) {
      console.warn("[counts] not counted", error);
    }
  });
