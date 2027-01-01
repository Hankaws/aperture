import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { SitePage } from "@/components/site/site-page";
import { SiteShell } from "@/components/site/site-shell";
import { PricingTable } from "@/components/site/pricing-table";
import { useAccount } from "@/lib/billing/use-account";
import { showPricing } from "@/lib/billing/pricing-visible";
import { readSalesOpen } from "@/lib/billing/sales-open.api";
import { confirmedPricingCheckout } from "@/lib/billing/checkout-availability";
import { paidPlansForSale, PRICING_INTRO } from "@/lib/billing/plans";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/pricing")({
  head: () => pageHead("pricing"),
  loader: () => readSalesOpen(),
  staleTime: 0,
  preloadStaleTime: 0,
  component: PricingPage,
});

function PricingPage() {
  const { account, loading, failed, user, isPending } = useAccount();
  const read = Route.useLoaderData();
  const canBuy =
    paidPlansForSale &&
    confirmedPricingCheckout({
      sales: read,
      pending: isPending || user?.isDevFallback === true,
      signedIn: Boolean(user),
      accountSales: account?.checkoutOpen,
      accountFresh: Boolean(account && !loading && !failed),
    });

  if (!showPricing) return <Navigate to="/" />;

  return (
    <SiteShell>
      <main className={SitePage.main}>
        <p className={SitePage.eyebrow}>Plans</p>
        <h1 className={SitePage.title}>Plans</h1>
        <p className="mt-4 max-w-2xl text-muted">{PRICING_INTRO}</p>
        <div className="mt-10">
          <PricingTable checkoutOpen={read} />
        </div>
        <div className="mt-14 max-w-2xl rounded-2xl border border-border bg-surface p-5">
          {canBuy ? (
            <>
              <h2 className="text-lg font-medium tracking-tight">Before you pay</h2>
              <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
                <li>
                  Hobby stays free. Your model key is still yours, and tokens on it are not marked
                  up.
                </li>
                <li>
                  Pro is the hosted check on your pull requests, plus 70 sandbox runs a month.
                </li>
                <li>Team starts at 2 seats, so the first bill is $58 a month before VAT.</li>
                <li>
                  Polar takes the card. Cancel in Settings → Plan → Manage billing. The plan lasts
                  until the period you already paid for.
                </li>
              </ul>
            </>
          ) : (
            <>
              <h2 className="text-lg font-medium tracking-tight">Already on Pro or Team?</h2>
              <p className="mt-3 text-sm leading-relaxed text-muted">
                Your plan goes on as it is. See it, or cancel it, in Settings → Plan → Manage
                billing.
              </p>
            </>
          )}
          <Link
            to="/settings"
            search={{ tab: "plan" }}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-4")}
          >
            Open your plan
          </Link>
        </div>
      </main>
    </SiteShell>
  );
}
