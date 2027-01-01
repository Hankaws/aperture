/** An unavailable or malformed read is never permission to open a checkout. */
export function confirmedPricingCheckout(input: {
  sales: unknown;
  pending: boolean;
  signedIn: boolean;
  accountSales: unknown;
  accountFresh: boolean;
}): boolean {
  return (
    input.sales === true &&
    !input.pending &&
    (!input.signedIn || (input.accountFresh && input.accountSales === true))
  );
}

/**
 * Scope an asynchronous navigation to the same committed account and availability.
 * An old response cannot become valid again after closing, switching or unmounting.
 * Claiming synchronously also prevents two clicks in the same render from starting work.
 */
export function createBillingActionFence() {
  let scope: object | null = null;
  let flight: object | null = null;

  return {
    open() {
      const token = {};
      scope = token;
      return () => {
        if (scope === token) scope = null;
      };
    },
    begin() {
      if (!scope || flight) return null;
      const token = scope;
      const request = {};
      flight = request;
      return {
        current: () => scope === token && flight === request,
        finish: () => {
          if (flight === request) flight = null;
        },
      };
    },
  };
}
