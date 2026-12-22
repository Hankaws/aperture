import { ANONYMOUS_POOL_ID, isVisitorUserId } from "@/lib/auth/visitor";
import { runWithOwnerFence } from "./account-run-fence";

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
  return runWithOwnerFence(
    signal,
    async () => {
      const [row] = await sql<{ live: boolean }>`
      select exists (select 1 from "user" where "id"=${userId})
        and not aperture_account_deleted(${userId}) as live
    `;
      return row?.live === true;
    },
    work,
  );
}
