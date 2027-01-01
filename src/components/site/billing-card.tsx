import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { type AccountSnapshot } from "@/lib/billing/api";
import { openPolarPortal, refreshPolarSubscription } from "@/lib/billing/polar.api";
import { planById } from "@/lib/billing/plans";
import { useBillingAction } from "@/lib/billing/use-billing-action";

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : "soon";

/** The notice is usually here within seconds. After these rounds of waiting Polar is asked. */
const ASK_AFTER = [5, 15];

/**
 * The subscription on Settings → Plan: when it renews or ends, a failed
 * payment, and Polar's billing page. After checkout it waits for Polar's
 * webhook, which is what actually changes the plan, and asks Polar itself
 * when that does not come.
 */
export function BillingCard({
  account,
  userId,
  justPaid,
  switching = null,
  refresh,
}: {
  account: AccountSnapshot;
  userId: string;
  justPaid: boolean;
  /** A plan switch just sent to Polar: shown as pending until its webhook lands. */
  switching?: { plan: "pro" | "team"; period: "monthly" | "yearly" } | null;
  refresh: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [waited, setWaited] = useState(0);
  const fence = useBillingAction(userId, false, false, Boolean(account.billing));
  const switchPending =
    switching !== null &&
    (account.plan !== switching.plan || account.billing?.period !== switching.period);
  // A team's member has a plan before their own payment is confirmed.
  const unconfirmed = justPaid && (account.plan === "hobby" || account.planFromTeam);
  const waiting = (unconfirmed || switchPending) && waited < 20;

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => {
      const asked = ASK_AFTER.includes(waited) ? refreshPolarSubscription() : Promise.resolve();
      void asked
        .catch(() => undefined)
        .then(refresh)
        .finally(() => setWaited((n) => n + 1));
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [waiting, waited, refresh]);

  // Its paid period is over and nothing said what came after.
  const overdue = account.billing?.overdue === true;
  useEffect(() => {
    if (!overdue) return;
    void refreshPolarSubscription()
      .then(({ changed }) => (changed ? refresh() : undefined))
      .catch(() => undefined);
  }, [overdue, refresh]);

  async function openBilling() {
    if (busy || !account.billing) return;
    const action = fence.begin();
    if (!action) return;
    setBusy(true);
    try {
      const portal = await openPolarPortal({ data: { expectedUserId: userId } });
      if (!action.current()) return;
      if (!portal.ok) {
        toast.error(portal.error);
        return;
      }
      window.location.assign(portal.url);
    } catch (error) {
      if (action.current())
        toast.error(error instanceof Error ? error.message : "Could not open billing");
    } finally {
      action.finish();
      setBusy(false);
    }
  }

  const name = planById(account.plan).name;
  const billing = account.billing;
  if (!billing && !justPaid) return null;
  const target = switching ? `${planById(switching.plan).name} ${switching.period}` : "";

  return (
    <div className="rounded-2xl border border-border bg-surface p-5" aria-live="polite">
      <p className="text-sm font-medium">Billing</p>
      <p className="mt-1 text-sm text-muted">
        {waiting && switchPending
          ? `Switching to ${target}. It shows here as soon as Polar confirms it, usually within a minute.`
          : waiting
            ? "Payment received. Your plan changes as soon as Polar confirms it, usually within a minute."
            : switchPending
              ? `Polar has not confirmed the switch to ${target} yet. Reload this page in a few minutes, and do not switch again.`
              : unconfirmed && !billing
                ? "Polar has not confirmed the payment yet. Reload this page in a few minutes, and do not pay again."
                : billing?.status === "active"
                  ? `${name}${billing.period ? ` ${billing.period}` : ""} renews on ${when(billing.until)}.`
                  : billing?.status === "canceling"
                    ? `${name} is cancelled and stays on until ${when(billing.until)}. Then this account moves to Hobby; nothing is deleted.`
                    : billing?.status === "past_due"
                      ? `The last payment failed. ${name} stays on until ${when(billing.until)} while Polar retries. Update your payment method to keep it.`
                      : account.planFromTeam
                        ? "Your own subscription has ended. Your plan is your team's now; nothing was deleted."
                        : "The subscription has ended. This account is on Hobby; nothing was deleted."}
      </p>
      {billing && (
        <Button
          className="mt-4"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void openBilling()}
        >
          {busy ? "Opening…" : "Manage billing"}
        </Button>
      )}
      {billing && (
        <p className="mt-2 text-xs text-subtle">
          Payment method, invoices and cancelling are on Polar&apos;s page.
        </p>
      )}
    </div>
  );
}
