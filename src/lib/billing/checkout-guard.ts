export type OwnedCheckout = {
  status: string;
  url: string | null;
  subscriptionId: string | null;
};
export type CheckoutDecision = "reuse" | "cancel" | "new" | "wait";

/** A locally old checkout is not necessarily closed at the provider. */
export function checkoutDecision(
  state: OwnedCheckout,
  sameRecentPrice: boolean,
  knownCanceledSubscription: string | null,
): CheckoutDecision {
  if (state.status === "canceled") return "new";
  if (state.status === "draft" || state.status === "ready")
    return sameRecentPrice && state.url ? "reuse" : "cancel";
  if (
    state.status === "completed" &&
    state.subscriptionId &&
    state.subscriptionId === knownCanceledSubscription
  )
    return "new";
  // Paid/billed/past_due, processing, an unrelated completed transaction and
  // unknown future statuses are not permission to make another payment.
  return "wait";
}

type DeletionBilling = {
  billing_checkout_txn: string | null;
  billing_subscription_id: string | null;
};
type DeletionProvider = {
  checkout: (id: string) => Promise<OwnedCheckout>;
  cancelCheckout: (id: string) => Promise<void>;
  cancelSubscription: (id: string) => Promise<void>;
};

/** Resolve the known outstanding checkout and all known subscriptions before
 * deleting the local account. Unknown payment outcomes block deletion.
 */
export async function settleBillingForDeletion(
  row: DeletionBilling,
  provider: DeletionProvider,
): Promise<void> {
  const subscriptions = new Set<string>();
  if (row.billing_subscription_id) subscriptions.add(row.billing_subscription_id);
  if (row.billing_checkout_txn) {
    const state = await provider.checkout(row.billing_checkout_txn);
    if (state.status === "draft" || state.status === "ready") {
      await provider.cancelCheckout(row.billing_checkout_txn);
    } else if (state.status === "completed" && state.subscriptionId) {
      subscriptions.add(state.subscriptionId);
    } else if (state.status !== "canceled") {
      throw new Error(
        "A checkout is still being processed. Wait for the payment to settle before deleting your account.",
      );
    }
  }
  for (const id of subscriptions) await provider.cancelSubscription(id);
}
