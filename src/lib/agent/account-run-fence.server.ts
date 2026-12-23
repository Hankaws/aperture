import { ANONYMOUS_POOL_ID, isVisitorUserId } from "@/lib/auth/visitor";
import { accountStaysLive, runWithOwnerFence } from "./account-run-fence";

export async function withAccountRunFence<T>(
  userId: string | undefined,
  signal: AbortSignal | undefined,
  work: (signal: AbortSignal | undefined, revoked?: AbortSignal) => Promise<T>,
): Promise<T> {
  // Runtime recovery isolation applies even to non-account replay paths.
  const { assertRuntimeDatabaseAvailable } = await import("@/lib/db");
  await assertRuntimeDatabaseAvailable();
  // These are non-account preview/replay paths; account deletion does not apply.
  if (!userId || userId === ANONYMOUS_POOL_ID || isVisitorUserId(userId)) return work(signal);
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  return runWithOwnerFence(signal, accountStaysLive(sql, userId), work);
}
