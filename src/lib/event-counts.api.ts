import { createServerFn } from "@tanstack/react-start";
import { countEventInput } from "./security/inputs";
import { dayOf, pruneBefore } from "./event-counts";

/** When this server copy last deleted counts older than KEEP_DAYS. */
let prunedAt = 0;

/**
 * Add one to today's count of `event`. Nothing about who sent it is read or kept, and nothing is
 * answered: a count that cannot be kept (no database, the shared limit reached) is dropped.
 */
export const countEvent = createServerFn({ method: "POST" })
  .validator(countEventInput)
  .handler(async ({ data }): Promise<void> => {
    try {
      const { overLimit } = await import("./security/rate-limit");
      // One limit for everyone together, so no address is ever used as a key.
      if (await overLimit("count", "everyone")) return;
      const { getSql } = await import("./db");
      const sql = await getSql();
      await sql`
        insert into event_counts (day, event, n) values (${dayOf(Date.now())}, ${data.event}, 1)
        on conflict (day, event) do update set n = event_counts.n + 1`;
      // Kept a year (KEEP_DAYS), no longer: pruned at most once a day by each server copy.
      const now = Date.now();
      if (now - prunedAt >= 86_400_000) {
        prunedAt = now;
        await sql`delete from event_counts where day < ${pruneBefore(now)}`;
      }
    } catch (error) {
      console.warn("[counts] not counted", error);
    }
  });
