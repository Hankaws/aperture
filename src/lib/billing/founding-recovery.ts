import { withBillingOperation } from "./operation-lock.ts";
import { releaseCanceledFounding } from "./founding.ts";

type Db = Parameters<typeof withBillingOperation>[0];
type Candidate = { user_id: string; checkout_id: string };

// Only the current attached checkout is eligible. A missing ID, timestamp or
// unresolved operation needs reconciliation, never a clock-based release.
const eligible = `from founding_slots f join user_settings u on u.user_id=f.user_id
 where f.checkout_id=u.billing_checkout_txn
 and u.billing_checkout_at <= now() - interval '24 hours'
 and (u.billing_subscription_id is null or u.billing_status='canceled')`;

export async function recoverFounding(
  db: Db,
  confirmCancellation: (txn: string, owner: string) => Promise<void>,
) {
  const candidates = await db.query<Candidate>(
    `select f.user_id,f.checkout_id ${eligible}
 and u.billing_operation_id is null order by random() limit 4`,
    [],
  );
  const outcomes = await Promise.allSettled(
    candidates.map(({ user_id: owner, checkout_id: txn }) =>
      withBillingOperation(db, owner, "checkout", async (operation) => {
        const current = await db.query(
          `select 1 ${eligible} and f.user_id=$1 and f.checkout_id=$2 and u.billing_operation_id::text=$3`,
          [owner, txn, operation.id],
        );
        if (!current.length) return false;
        // The provider helper verifies ownership and only cancels draft/ready transactions.
        // A retry first reads Paddle again, including after a lost cancellation response.
        await confirmCancellation(txn, owner);
        await releaseCanceledFounding(db, owner, txn);
        return true;
      }),
    ),
  );
  return {
    checked: candidates.length,
    released: outcomes.filter((r) => r.status === "fulfilled" && r.value).length,
    deferred: outcomes.filter((r) => r.status === "rejected").length,
  };
}

export async function refreshFoundingHold(db: Db, owner: string, txn: string, operation: string) {
  const rows = await db.query(
    `update user_settings set billing_checkout_at=now()
 where user_id=$1 and billing_checkout_txn=$2 and billing_operation_id::text=$3
 and (billing_subscription_id is null or billing_status='canceled') returning user_id`,
    [owner, txn, operation],
  );
  if (rows.length !== 1) throw new Error("Checkout changed. Refresh your plan before continuing.");
}
