import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { PLAN_CHECKOUT_URLS, planCheckoutCta } from "@/lib/billing/checkout-urls";
import { foundingPriceNote, paidPlansForSale, PLANS, planPriceUnit, publicPlanCard, type Plan, type PlanId } from "@/lib/billing/plans";
import { clearWaitlistEmail, readWaitlistEmail, saveWaitlistEmail, waitlistEmailOk, type WaitlistPlan } from "@/lib/billing/waitlist";
import { changePlan, previewPlanChange, setPlan, startCheckout } from "@/lib/billing/api";
import type { BillingView } from "@/lib/billing/subscription";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { cn } from "@/lib/utils";

type Period = "monthly" | "yearly";
type Quote = { plan: "pro" | "team"; period: Period; action: "charge" | "credit"; amount: string; currency: string };
type PaidPlanId = "pro" | "team";

/** Paddle's amount, in the currency's minor units ("1850" USD), as the person reads it ("$18.50"). */
function money(amount: string, currency: string): string {
  const format = new Intl.NumberFormat(undefined, { style: "currency", currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(Number(amount) / 10 ** digits);
}

function isPaidPlan(id: PlanId): id is PaidPlanId {
  return id === "pro" || id === "team";
}

export function PricingTable({
  currentPlan,
  billing,
}: {
  currentPlan?: PlanId;
  /** Kept so callers can still pass the account's checkout flag; public CTAs use PLAN_CHECKOUT_URLS. */
  checkoutOpen?: boolean;
  /** The account's subscription: with one, a paid plan is switched to, not bought again. */
  billing?: BillingView | null;
}) {
  const [busy, setBusy] = useState<PlanId | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const subscribed = Boolean(billing && billing.status !== "ended");
  const period: Period = billing?.period === "yearly" ? "yearly" : "monthly";
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();

  async function activate(id: PlanId) {
    if (isPending) return;
    if (!user) {
      void navigate({ to: "/login", search: { next: "/pricing" } });
      return;
    }
    if (subscribed && id === "hobby") {
      toast.message(
        "To move to Hobby, cancel the subscription in Settings → Plan → Manage billing. It ends with the period you paid for.",
      );
      return;
    }
    setBusy(id);
    if (paidPlansForSale && subscribed && id !== "hobby") {
      // A subscriber switches: show what Paddle will charge or credit before anything changes.
      try {
        const next = await previewPlanChange({ data: { plan: id, period } });
        setQuote({ plan: id, period, ...next });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not price this change");
      }
      setBusy(null);
      return;
    }
    try {
      if (id === "hobby") {
        await setPlan({ data: id });
        toast.success("Hobby is active on this account");
        void navigate({ to: "/settings", search: { tab: "plan" } });
        setBusy(null);
        return;
      }
      // Paid public checkout is a Polar URL on the button, not this path.
      // A forced click still reaches the server, which refuses when checkout is closed.
      const { url } = await startCheckout({ data: { plan: id, period: "monthly" } });
      window.location.assign(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update plan");
      setBusy(null);
    }
  }

  async function confirmSwitch(target: Quote) {
    setBusy(target.plan);
    try {
      await changePlan({ data: { plan: target.plan, period: target.period } });
      setQuote(null);
      void navigate({ to: "/settings", search: { tab: "plan", switched: `${target.plan}-${target.period}` } });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not change plan");
    }
    setBusy(null);
  }

  return (
    <div>
      <div className="grid gap-4 md:grid-cols-3">
        {PLANS.map((plan) => {
          const card = publicPlanCard(plan);
          const active = currentPlan === plan.id && (!subscribed || plan.monthly === 0 || !billing?.period || billing.period === period);
          const switchLabel =
            subscribed && plan.monthly > 0 && !active && paidPlansForSale
              ? currentPlan === plan.id
                ? `Switch to ${period}`
                : `Switch to ${plan.name}`
              : null;
          const asking = !card.comingSoon && quote && quote.plan === plan.id && quote.period === period ? quote : null;
          return (
            <article
              key={plan.id}
              className={cn(
                "flex flex-col rounded-2xl border bg-surface p-5",
                plan.featured ? "border-fg/30" : "border-border",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">{plan.name}</p>
              </div>
              <p className="mt-1 text-sm text-muted">{card.blurb}</p>
              {card.showPrice ? (
                <>
                  <p className="mt-5 font-medium tracking-tight">
                    <span className="text-4xl">${plan.monthly}</span>
                    <span className="text-sm text-muted">{planPriceUnit(plan)}</span>
                  </p>
                  {plan.monthly === 0 ? (
                    <p className="mt-1 text-xs text-subtle">No card required</p>
                  ) : (
                    foundingPriceNote(plan) && <p className="mt-1 text-xs text-subtle">{foundingPriceNote(plan)}</p>
                  )}
                </>
              ) : (
                <div className="mt-5 flex-1" />
              )}
              {card.features.length > 0 && (
                <ul className="mt-5 flex flex-1 flex-col gap-2 text-sm text-muted">
                  {card.features.map((feature) => (
                    <li key={feature} className="flex gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden="true" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              )}
              {asking ? (
                <div className="mt-6 rounded-xl border border-border bg-elevated p-3 text-sm" aria-live="polite">
                  <p className="text-fg">
                    {asking.action === "charge"
                      ? `You pay ${money(asking.amount, asking.currency)} now for the rest of this period.`
                      : `${money(asking.amount, asking.currency)} of what you paid goes toward your next payments.`}{" "}
                    Then {plan.name} is ${plan.monthly} a month.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" disabled={busy === plan.id} onClick={() => void confirmSwitch(asking)}>
                      {busy === plan.id ? "Switching…" : `Switch to ${plan.name}`}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy === plan.id} onClick={() => setQuote(null)}>
                      Keep current plan
                    </Button>
                  </div>
                </div>
              ) : (
                <PlanButton
                  plan={plan}
                  active={active}
                  busy={busy === plan.id}
                  pending={isPending}
                  switchLabel={switchLabel}
                  subscribed={subscribed}
                  comingSoon={card.comingSoon}
                  onActivate={() => void activate(plan.id)}
                />
              )}
            </article>
          );
        })}
      </div>
      <p className="mt-6 text-center text-xs text-subtle">
        <Link
          to="/settings"
          search={{ tab: "models" }}
          className="inline-flex min-h-6 items-center text-subtle underline decoration-border underline-offset-2 hover:text-fg"
        >
          Bring your own key
        </Link>
        {paidPlansForSale
          ? ". We don't mark up tokens on a key you attached. Prices exclude VAT, which is added at checkout where it applies. Cancel anytime."
          : ". We don't mark up tokens on a key you attached."}
      </p>
    </div>
  );
}

function WaitlistJoin({ plan, onActivate }: { plan: WaitlistPlan; onActivate: () => void }) {
  const [email, setEmail] = useState("");
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    try {
      setSaved(readWaitlistEmail(plan, window.localStorage));
    } catch {
      setSaved(null);
    }
  }, [plan]);

  if (saved) {
    return (
      <div className="mt-6">
        <p className="text-sm text-muted">
          Saved on this browser for {plan === "pro" ? "Pro" : "Team"}: {saved}. It does not leave this browser.
        </p>
        <button
          type="button"
          className="mt-2 text-sm text-fg underline underline-offset-2"
          onClick={() => {
            try {
              clearWaitlistEmail(plan, window.localStorage);
            } catch {
              // Storage blocked: the form opens again for this page only.
            }
            setSaved(null);
            setEmail("");
            setOpen(true);
          }}
        >
          Use a different email
        </button>
      </div>
    );
  }

  return (
    <div className="mt-6">
      <Button
        className="h-11 w-full"
        variant="outline"
        // A forced handler still reaches the server so smoke tests can prove
        // paid plans are refused while checkout is closed.
        onClick={() => {
          setOpen(true);
          onActivate();
        }}
      >
        Join waitlist
      </Button>
      {open && (
        <form
          className="mt-2 flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!waitlistEmailOk(email)) {
              toast.error("Enter an email address.");
              return;
            }
            try {
              const clean = saveWaitlistEmail(plan, email, window.localStorage);
              setSaved(clean);
              toast.message("Saved on this browser. It does not leave this browser.");
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Could not save that email");
            }
          }}
        >
          <label className="sr-only" htmlFor={`waitlist-${plan}`}>
            Email for the {plan} waitlist
          </label>
          <input
            id={`waitlist-${plan}`}
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="Email, saved on this browser"
            className="h-11 w-full rounded-xl border border-border bg-bg px-3 text-sm text-fg placeholder:text-subtle"
          />
          <button
            type="submit"
            className="h-11 w-full rounded-xl border border-border text-sm text-fg hover:border-fg/30"
          >
            Save email
          </button>
        </form>
      )}
    </div>
  );
}

function PlanButton({
  plan,
  active,
  busy,
  pending,
  switchLabel,
  subscribed,
  comingSoon,
  onActivate,
}: {
  plan: Plan;
  active: boolean;
  busy: boolean;
  pending: boolean;
  switchLabel: string | null;
  subscribed: boolean;
  comingSoon: boolean;
  onActivate: () => void;
}) {
  // Paid plans are not sold: never turn the button into a checkout link,
  // even if a Polar URL is set in the environment.
  const checkout =
    !comingSoon && isPaidPlan(plan.id) ? planCheckoutCta(plan.id, plan.cta, PLAN_CHECKOUT_URLS) : null;
  const buttonClass = "mt-6 h-11 w-full";

  if (comingSoon && (plan.id === "pro" || plan.id === "team")) {
    return (
      <WaitlistJoin plan={plan.id} onActivate={onActivate} />
    );
  }

  if (active) {
    return (
      <Button className={buttonClass} variant={plan.featured ? "default" : "outline"} disabled>
        Current plan
      </Button>
    );
  }

  // A subscriber already paying switches through the existing billing path.
  if (subscribed && isPaidPlan(plan.id)) {
    return (
      <Button
        className={buttonClass}
        variant={plan.featured ? "default" : "outline"}
        disabled={busy || pending}
        onClick={onActivate}
      >
        {busy ? "Pricing the change…" : (switchLabel ?? plan.cta)}
      </Button>
    );
  }

  if (checkout?.kind === "link") {
    return (
      <a
        href={checkout.href}
        className={cn(buttonVariants({ variant: plan.featured ? "default" : "outline" }), buttonClass)}
      >
        {checkout.label}
      </a>
    );
  }

  if (checkout?.kind === "soon") {
    return (
      <Button
        className={buttonClass}
        variant={plan.featured ? "default" : "outline"}
        disabled
        // A forced handler still reaches the server so smoke tests can prove
        // paid plans are refused while checkout is closed.
        onClick={onActivate}
      >
        {checkout.label}
      </Button>
    );
  }

  return (
    <Button
      className={buttonClass}
      variant={plan.featured ? "default" : "outline"}
      disabled={busy || pending}
      onClick={onActivate}
    >
      {busy ? "Activating…" : plan.cta}
    </Button>
  );
}
