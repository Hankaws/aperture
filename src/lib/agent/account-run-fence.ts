import { monitorClaim } from "../jobs/claim-monitor.ts";

/** Follow deletion across server instances without regarding a cached session
 * or a completed remote request as proof that the account is still active.
 */
export async function runWithOwnerFence<T>(
  parent: AbortSignal | undefined,
  ownerIsLive: () => Promise<boolean>,
  work: (signal: AbortSignal, revoked: AbortSignal) => Promise<T>,
  pollMs = 2000,
): Promise<T> {
  const controller = new AbortController();
  const monitor = monitorClaim(controller, ownerIsLive, pollMs);
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  const stopped = () => new Error("The account is no longer available or the run was stopped.");
  try {
    if (signal.aborted || !(await monitor.check()) || signal.aborted) throw stopped();
    const result = await work(signal, controller.signal);
    // The parent may be an ordinary inline deadline: preserve the loop
    // result (including partial work) unless account ownership was lost.
    if (controller.signal.aborted || !(await monitor.check())) throw stopped();
    return result;
  } finally {
    monitor.release();
  }
}

/**
 * Asks, each time it is called, whether a run for this account may carry on: the
 * account exists, is not deleted, and the database has not been recovered since
 * the first call. Whatever authorized a run before a recovery may have been
 * revoked since the backup it came from.
 */
export function accountStaysLive(
  sql: { query<T>(text: string, params?: unknown[]): Promise<T[]> },
  userId: string,
): () => Promise<boolean> {
  let startedIn: string | undefined;
  return async () => {
    const [row] = await sql.query<{ live: boolean; recovery: string }>(
      `select exists (select 1 from "user" where "id"=$1)
         and not aperture_account_deleted($1) as live,
         coalesce((select recovery_id::text from credential_recovery where singleton),'') as recovery`,
      [userId],
    );
    if (!row) return false;
    startedIn ??= row.recovery;
    return row.live === true && row.recovery === startedIn;
  };
}
