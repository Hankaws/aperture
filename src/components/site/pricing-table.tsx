import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { PLAN_CHECKOUT_URLS, planCheckoutCta } from "@/lib/billing/checkout-urls";
import { setPlan } from "@/lib/billing/api";
import { openPolarPortal, startPolarCheckout } from "@/lib/billing/polar.api";
import {
  paidPlansForSale,
  PLANS,
  planPriceUnit,
  publicPlanCard,
  type Plan,
  type PlanId,
} from "@/lib/billing/plans";
import type { BillingView } from "@/lib/billing/subscription";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { cn } from "@/lib/utils";

/** sonner loads on the click that needs a message, not with the page. */
async function toast(...args: Parameters<(typeof import("sonner"))["toast"]["message"]>) {
  const { toast } = await import("sonner");
  return toast(...args);
}
toast.error = async (...args: Parameters<(typeof import("sonner"))["toast"]["error"]>) => {
  const { toast } = await import("sonner");
  return toast.error(...args);
};
toast.success = async (...args: Parameters<(typeof import("sonner"))["toast"]["success"]>) => {
  const { toast } = await import("sonner");
  return toast.success(...args);
};

type PaidPlanId = "pro" | "team";

function isPaidPlan(id: PlanId): id is PaidPlanId {
  return id === "pro" || id === "team";
}

export function PricingTable({
  currentPlan,
  checkoutOpen,
  billing,
  planFromTeam = false,
}: {
  currentPlan?: PlanId;
  /** Whether this server sells the paid plans. Left out when that is not known. */
  checkoutOpen?: boolean;
  /** The account's subscription: with one, a paid plan is switched to, not bought again. */
  billing?: BillingView | null;
  /** The plan is the team's: buying one's own is what taking a team over needs. */
  planFromTeam?: boolean;
}) {
  const [busy, setBusy] = useState<PlanId | null>(null);
  const subscribed = Boolean(billing && billing.status !== "ended");
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();

  async function activate(id: PlanId) {
    if (isPending) return;
    if (!user) {
      void navigate({ to: "/login", search: { next: "/pricing" } });
      return;
    }
    if (subscribed && id === "hobby") {
      toast(
        "To move to Hobby, cancel the subscription in Settings → Plan → Manage billing. It ends with the period you paid for.",
      );
      return;
    }
    setBusy(id);
    try {
      if (id === "hobby") {
        await setPlan({ data: id });
        toast.success("Hobby is active on this account");
        void navigate({ to: "/settings", search: { tab: "plan" } });
        return;
      }
      if (subscribed) {
        const portal = await openPolarPortal();
        if (!portal.ok) {
          toast.error(portal.error);
          return;
        }
        window.location.assign(portal.url);
        return;
      }
      const result = await startPolarCheckout({ data: { plan: id } });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      window.location.assign(result.url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update plan");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {PLANS.map((plan) => {
          const card = publicPlanCard(plan);
          const current = currentPlan === plan.id;
          const buyOwn =
            current && planFromTeam && !subscribed && !card.comingSoon && checkoutOpen !== false;
          const active = current && !buyOwn;
          const switchLabel =
            subscribed && plan.monthly > 0 && !active && paidPlansForSale ? "Manage billing" : null;
          return (
            <article
              key={plan.id}
              className={cn(
                "flex flex-col rounded-2xl border p-5",
                plan.featured ? "border-fg/30 bg-elevated" : "border-border bg-surface",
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
                  ) : plan.perSeat ? (
                    <p className="mt-1 text-xs text-subtle">2 seats minimum. Billed monthly.</p>
                  ) : (
                    <p className="mt-1 text-xs text-subtle">Billed monthly</p>
                  )}
                </>
              ) : (
                <>
                  <p className="mt-5 font-medium tracking-tight">
                    <span className="text-4xl">Soon</span>
                  </p>
                  <p className="mt-1 text-xs text-subtle">Price shown at launch</p>
                </>
              )}
              <div className="mt-5 flex-1">
                <FeatureList features={card.features} />
                {plan.alsoIncluded && (
                  <div className="mt-5 border-t border-border pt-4">
                    <p className="mb-3 text-xs text-subtle">
                      Included from {plan.alsoIncluded.from}
                    </p>
                    <FeatureList features={plan.alsoIncluded.features} />
                  </div>
                )}
              </div>
              <PlanButton
                plan={plan}
                active={active}
                busy={busy === plan.id}
                pending={isPending}
                switchLabel={switchLabel}
                subscribed={subscribed}
                comingSoon={card.comingSoon}
                closed={checkoutOpen === false}
                cta={buyOwn ? `Buy your own ${plan.name} plan` : card.cta}
                onActivate={() => void activate(plan.id)}
              />
            </article>
          );
        })}
        <EnterpriseCard />
      </div>
      <p className="mt-6 text-center text-xs text-subtle">
        <Link
          to="/settings"
          search={{ tab: "models" }}
          className="inline-flex min-h-6 items-center text-subtle underline decoration-border underline-offset-2 hover:text-fg"
        >
          Bring your own key
        </Link>
        {paidPlansForSale && checkoutOpen !== false
          ? ". We don't mark up tokens on a key you attached. Prices exclude VAT, which is added at checkout where it applies. Cancel anytime."
          : ". We don't mark up tokens on a key you attached."}
      </p>
    </div>
  );
}

function FeatureList({ features }: { features: string[] }) {
  return (
    <ul className="flex flex-col gap-2 text-sm text-muted">
      {features.map((feature) => (
        <li key={feature} className="flex gap-2">
          <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden="true" />
          <span>{feature}</span>
        </li>
      ))}
    </ul>
  );
}

const ENTERPRISE_FEATURES = [
  "Mode 2, spec-only: 0% raw company data leakage to external model providers",
  "The model only ever sees specs and instructions written by your team",
  "Tab, inline edit, reviews and external agents stay off, because they send code",
  "Lock a deployment of your own to it with one setting",
  "A console for your team: owner, admin, viewer and member, and a log of every change",
];

/** Built like the plan cards beside it. It is not a plan an account can hold, so it leads to contact. */
function EnterpriseCard() {
  return (
    <article className="flex flex-col rounded-2xl border border-border bg-surface p-5">
      <p className="text-sm font-medium">Enterprise</p>
      <p className="mt-1 text-sm text-muted">
        For companies that need a hard boundary on what reaches a model provider.
      </p>
      <p className="mt-5 font-medium tracking-tight">
        <span className="text-4xl">Custom</span>
      </p>
      <p className="mt-1 text-xs text-subtle">Price on request</p>
      <div className="mt-5 flex-1">
        <FeatureList features={ENTERPRISE_FEATURES} />
      </div>
      <Link
        to="/about"
        hash="contact-heading"
        className={cn(buttonVariants({ variant: "outline" }), "mt-6 h-11 w-full")}
      >
        Contact us
      </Link>
    </article>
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
  closed,
  cta,
  onActivate,
}: {
  plan: Plan;
  active: boolean;
  busy: boolean;
  pending: boolean;
  switchLabel: string | null;
  subscribed: boolean;
  comingSoon: boolean;
  /** On sale, but not from this server: a copy someone runs, or a checkout that is not set up. */
  closed: boolean;
  /** What the button says, from the public card. */
  cta: string;
  onActivate: () => void;
}) {
  // On sale, a static Polar link is used when one is configured. Otherwise the button
  // asks the hosted server to open a Polar checkout for this account.
  const checkout =
    !comingSoon && isPaidPlan(plan.id) ? planCheckoutCta(plan.id, cta, PLAN_CHECKOUT_URLS) : null;
  const buttonClass = "mt-6 h-11 w-full";

  if (active) {
    return (
      <Button className={buttonClass} variant={plan.featured ? "default" : "outline"} disabled>
        Current plan
      </Button>
    );
  }

  if (comingSoon) {
    return (
      <Button className={buttonClass} variant="outline" disabled>
        {cta}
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
        {busy ? "Opening billing…" : (switchLabel ?? plan.cta)}
      </Button>
    );
  }

  if (checkout?.kind === "link") {
    return (
      <a
        href={checkout.href}
        className={cn(
          buttonVariants({ variant: plan.featured ? "default" : "outline" }),
          buttonClass,
        )}
      >
        {checkout.label}
      </a>
    );
  }

  if (closed && isPaidPlan(plan.id)) {
    return (
      <Button className={buttonClass} variant="outline" disabled>
        Not sold on this site
      </Button>
    );
  }

  // No static Polar link: the hosted server creates a checkout for this account.
  return (
    <Button
      className={buttonClass}
      variant={plan.featured ? "default" : "outline"}
      disabled={busy || pending}
      onClick={onActivate}
    >
      {busy ? "Opening checkout…" : cta}
    </Button>
  );
}
