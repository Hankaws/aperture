import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Input } from "@/components/ui/input";
import { useBillingAction } from "@/lib/billing/use-billing-action";
import { openPolarPortal, startPolarCheckout } from "@/lib/billing/polar.api";
import { createTeamOrg, getBillingUsage, getTeamOrg } from "@/lib/billing/team.api";
import type { BillingUsageView } from "@/lib/billing/usage.server";
import type { TeamOrgView } from "@/lib/billing/team-org.server";

function Meter({ id, label, used, cap }: { id: string; label: string; used: number; cap: number }) {
  const value = Math.min(used, Math.max(cap, 0));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span id={id} className="text-sm text-fg">
          {label}
        </span>
        <span className="text-sm text-muted">
          {cap > 0 ? `${used} of ${cap}` : "Not on this plan"}
        </span>
      </div>
      {cap > 0 && (
        // The browser's own bar has a track as light as a full one.
        <progress
          aria-labelledby={id}
          className="mt-2 block h-2 w-full appearance-none overflow-hidden rounded-full border-0 bg-border [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-border [&::-webkit-progress-value]:bg-accent"
          max={cap}
          value={value}
        />
      )}
    </div>
  );
}

/**
 * Settings → Plan: the signed-in account's deployment mode, plan, sandbox
 * runs against the monthly quota, and live background jobs against the cap.
 * The upgrade button appears only when the server says hosted Polar sales are
 * enabled. The billing page stays for whoever has a customer there, so that a
 * subscriber can cancel while sales are off.
 */
export function BillingUsagePanel({
  userId,
  checkoutOpen,
  refreshAccount,
}: {
  userId: string;
  checkoutOpen: boolean;
  refreshAccount: () => Promise<unknown>;
}) {
  const [usage, setUsage] = useState<BillingUsageView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const canBuy =
    checkoutOpen === true &&
    !loading &&
    !error &&
    usage?.salesEnabled === true &&
    usage?.signedIn === true &&
    usage?.upgradeAvailable === true;
  // The existing subscriber's right to manage or cancel does not depend on sales.
  const canManage = usage?.portalAvailable === true;
  const fence = useBillingAction(userId, false, canBuy, canManage);

  const load = useCallback(async () => {
    const token = ++revision.current;
    setLoading(true);
    try {
      const result = await getBillingUsage();
      if (token !== revision.current) return;
      if (result.ok) {
        setUsage(result.usage);
        setError(null);
      } else {
        setError(result.error);
      }
    } catch {
      if (token === revision.current) setError("Could not load usage for this account right now.");
    } finally {
      if (token === revision.current) setLoading(false);
    }
  }, []);

  const invalidate = useCallback(() => {
    revision.current++;
  }, []);
  useEffect(() => {
    void load();
    return invalidate;
  }, [load, invalidate]);

  async function upgrade() {
    if (!canBuy || busy) return;
    const action = fence.begin();
    if (!action) return;
    setBusy(true);
    try {
      const result = await startPolarCheckout({ data: { plan: "pro", expectedUserId: userId } });
      if (!action.current()) return;
      if (result.ok) window.location.assign(result.url);
      else toast.error(result.error);
    } catch {
      if (action.current()) toast.error("Could not start checkout");
    } finally {
      action.finish();
      setBusy(false);
    }
  }

  async function portal() {
    if (!canManage || busy) return;
    const action = fence.begin();
    if (!action) return;
    setBusy(true);
    try {
      const result = await openPolarPortal({ data: { expectedUserId: userId } });
      if (!action.current()) return;
      if (result.ok) window.location.assign(result.url);
      else toast.error(result.error);
    } catch {
      if (action.current()) toast.error("Could not open billing");
    } finally {
      action.finish();
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="billing-usage-heading"
      className="rounded-2xl border border-border bg-surface p-5"
    >
      <h2 id="billing-usage-heading" className="text-lg font-medium tracking-tight">
        Usage
      </h2>
      {error && (
        <p role="status" className="mt-2 text-sm text-muted">
          {error}
        </p>
      )}
      {usage && (
        <>
          <p className="mt-1 text-sm text-muted">
            {usage.deployment === "hosted" ? "Hosted service" : "Self-hosted"} · {usage.planName}{" "}
            plan
          </p>
          <div className="mt-5 space-y-4">
            <Meter
              id="usage-sandbox"
              label="Server sandbox runs this month"
              used={usage.sandbox.used}
              cap={usage.sandbox.cap}
            />
            <Meter
              id="usage-jobs"
              label="Background jobs running now"
              used={usage.backgroundJobs.used}
              cap={usage.backgroundJobs.cap}
            />
          </div>
          {usage.team && (
            <p className="mt-4 text-sm text-muted">
              Team seats: {usage.team.assignedSeats} of {usage.team.seats} assigned. You are{" "}
              {usage.team.role === "owner"
                ? "the owner"
                : usage.team.role === "admin"
                  ? "an admin"
                  : `a ${usage.team.role}`}
              .
            </p>
          )}
          {(canBuy || canManage) && (
            <div className="mt-5 flex flex-wrap gap-2">
              {canBuy && (
                <Button size="sm" disabled={busy} onClick={() => void upgrade()}>
                  Upgrade
                </Button>
              )}
              {canManage && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void portal()}>
                  Manage billing
                </Button>
              )}
            </div>
          )}
        </>
      )}
      {usage?.deployment === "hosted" && usage.signedIn && (
        <TeamOrgPanel onChange={() => Promise.all([load(), refreshAccount()])} />
      )}
    </section>
  );
}

function TeamOrgPanel({ onChange }: { onChange: () => Promise<unknown> }) {
  const [org, setOrg] = useState<TeamOrgView | null>(null);
  const [canCreate, setCanCreate] = useState(false);
  const [paidSeats, setPaidSeats] = useState<number | null>(null);
  const [hidden, setHidden] = useState(true);
  const [name, setName] = useState("");
  const [seats, setSeats] = useState("2");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await getTeamOrg();
      // What is shown stays: one read that failed says nothing about the team.
      if (!result.ok) return;
      setHidden(false);
      setOrg(result.org);
      setCanCreate(result.canCreate);
      setPaidSeats(result.paidSeats);
    } catch {
      // As above.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(
    action: () => Promise<{ ok: true; org: TeamOrgView | null } | { ok: false; error: string }>,
  ) {
    setBusy(true);
    try {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      await load();
      await onChange();
    } catch {
      toast.error("Could not update the team");
    } finally {
      setBusy(false);
    }
  }

  if (hidden || (!org && !canCreate)) return null;

  return (
    <div className="mt-6 border-t border-border pt-5">
      <h3 className="text-base font-medium tracking-tight">Team organization</h3>
      {!org && canCreate && (
        <form
          className="mt-3 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() =>
              createTeamOrg({
                data: {
                  name: name || undefined,
                  seats: paidSeats === null ? Number(seats) : undefined,
                },
              }),
            );
          }}
        >
          <p className="text-sm text-muted">
            Create a team to share sandbox runs across seats. You become the owner.
            {paidSeats !== null && ` Your subscription has ${paidSeats} seats.`}
          </p>
          <div>
            <label htmlFor="team-org-name" className="text-sm text-fg">
              Team name
            </label>
            <Input
              id="team-org-name"
              className="mt-1"
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {paidSeats === null && (
            <div>
              <label htmlFor="team-org-seats" className="text-sm text-fg">
                Seats
              </label>
              <Input
                id="team-org-seats"
                className="mt-1"
                type="number"
                min={2}
                max={500}
                value={seats}
                onChange={(event) => setSeats(event.target.value)}
              />
            </div>
          )}
          <Button size="sm" type="submit" disabled={busy}>
            Create team
          </Button>
        </form>
      )}
      {org && (
        <div className="mt-3 space-y-4">
          <p className="text-sm text-muted">
            {org.name ?? "Your team"} · {org.assignedSeats} of {org.seats} seats assigned · pooled
            sandbox runs {org.sandboxPool.used} of {org.sandboxPool.cap} this month
          </p>
          {!org.active ? (
            <p className="text-sm text-muted">
              The team&apos;s plan has ended, so its seats give nothing until it is renewed.
            </p>
          ) : (
            org.assignedSeats > org.seats && (
              <p className="text-sm text-muted">
                There are more people than seats. Whoever joined last goes without one.
              </p>
            )
          )}
          <Link to="/team" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Open the team console
          </Link>
        </div>
      )}
    </div>
  );
}
