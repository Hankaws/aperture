import { useLayoutEffect, useState } from "react";
import { createBillingActionFence } from "./checkout-availability";

/** A response only belongs to the currently committed account and billing state. */
export function useBillingAction(
  userId: string | null,
  pending: boolean,
  checkoutOpen: boolean,
  portalAvailable: boolean,
) {
  const [fence] = useState(createBillingActionFence);
  useLayoutEffect(() => fence.open(), [fence, userId, pending, checkoutOpen, portalAvailable]);
  return fence;
}
