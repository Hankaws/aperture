import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { SiteNav } from "@/components/site/site-nav";
import { SiteFooter } from "@/components/site/site-footer";
import { PricingTable } from "@/components/site/pricing-table";
import { useAccount } from "@/lib/billing/use-account";
import { showPricing } from "@/lib/billing/pricing-visible";
import { paidPlansForSale, PRICING_INTRO } from "@/lib/billing/plans";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/pricing")({
  head: () => pageHead("pricing"),
  component: PricingPage,
});

function PricingPage() {
  const { account } = useAccount();

  if (!showPricing) return <Navigate to="/" />;

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <SiteNav />
      <main className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <p className="text-center text-xs font-medium tracking-[0.16em] text-subtle uppercase">
          Plans
        </p>
        <h1 className="mt-4 text-center text-4xl font-medium tracking-tight sm:text-5xl">Plans</h1>
        <p className="mx-auto mt-3 max-w-2xl text-center text-muted">{PRICING_INTRO}</p>
        <div className="mt-10">
          <PricingTable
            currentPlan={account?.plan}
            checkoutOpen={account?.checkoutOpen}
            billing={account?.billing}
          />
        </div>
        <div className="mx-auto mt-14 max-w-2xl rounded-2xl border border-border bg-surface p-5">
          {paidPlansForSale ? (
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
      <SiteFooter />
    </div>
  );
}
