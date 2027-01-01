import { createServerFn } from "@tanstack/react-start";
import { showPricing } from "./pricing-visible";

const salesOpen = createServerFn({ method: "GET" }).handler(async (): Promise<boolean> => {
  const { setResponseHeader } = await import("@tanstack/react-start/server");
  setResponseHeader("Cache-Control", "no-store");
  const { commercialSalesEnabled } = await import("./entitlements");
  return commercialSalesEnabled(process.env);
});

/**
 * Whether this server sells the paid plans, for a page that shows them to someone who may not be
 * signed in. Undefined when it could not be read, and where no plans are shown: a page must open
 * all the same, and the server refuses a checkout it does not sell whatever the page offers.
 */
export async function readSalesOpen(): Promise<boolean | undefined> {
  if (!showPricing) return undefined;
  return salesOpen()
    .then((open) => (typeof open === "boolean" ? open : undefined))
    .catch(() => undefined);
}
