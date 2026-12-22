/** The database's reusable, parameterized query surface. */
type Query = { query<T>(text: string, params?: unknown[]): Promise<T[]> };
export type BillingOperationKind = "checkout" | "change" | "delete";

export const BILLING_BUSY =
  "Another billing operation is pending. Wait for it to finish; if it does not, contact support before paying again.";

export type BillingOperation = {
  id: string;
  /** Call immediately before a non-idempotent provider mutation. */
  uncertain: () => void;
  /** Call only once the outcome is known and any necessary ID is stored. */
  resolved: () => void;
};

/**
 * A durable claim is held across the provider request, not a long-running
 * database transaction. An ambiguous provider response or process crash
 * requires reconciliation, never an automatic second charge.
 */
export async function withBillingOperation<T>(
  sql: Query,
  userId: string,
  kind: BillingOperationKind,
  work: (operation: BillingOperation) => Promise<T>,
): Promise<T> {
  const id = crypto.randomUUID();
  const [row] = await sql.query<{ claimed: boolean }>(
    "select aperture_claim_billing_operation($1,$2,$3) as claimed",
    [userId, id, kind],
  );
  if (!row?.claimed) throw new Error(BILLING_BUSY);
  let uncertain = false;
  try {
    return await work({
      id,
      uncertain: () => {
        uncertain = true;
      },
      resolved: () => {
        uncertain = false;
      },
    });
  } finally {
    if (!uncertain) {
      await sql.query(
        "update user_settings set billing_operation_id=null,billing_operation_kind=null,billing_operation_started_at=null where user_id=$1 and billing_operation_id=$2",
        [userId, id],
      );
    }
  }
}
