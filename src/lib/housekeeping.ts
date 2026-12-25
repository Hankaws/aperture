import { removeOldJobs, type Query } from "./jobs/retention.ts";

const DAY_MS = 86_400_000;

/** When this server copy last cleaned up. */
let cleanedAt = 0;

/**
 * Removes what has had its time, for every account: background jobs after 30 days, and sign-ins
 * that ran out, with the address and browser they hold. A page only cleans up for the person who
 * opens it, and not everybody comes back. At most once a day for each server copy.
 */
export async function removeExpired(query: Query, now = Date.now()): Promise<void> {
  if (now - cleanedAt < DAY_MS) return;
  cleanedAt = now;
  await removeOldJobs(query);
  await query(`delete from "session" where "expiresAt" < now()`, []);
}
