import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { openPolarPortal, startPolarCheckout } from "@/lib/billing/polar.api";
import {
  addTeamOrgMember,
  createTeamOrg,
  getBillingUsage,
  getTeamOrg,
  leaveTeamOrg,
  removeTeamOrgMember,
  setTeamOrgSeats,
} from "@/lib/billing/team.api";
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
 * Upgrade and billing-portal buttons appear only when the server says hosted
 * Polar sales are enabled, so nothing commercial shows while sales are off.
 */
export function BillingUsagePanel() {
  const [usage, setUsage] = useState<BillingUsageView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await getBillingUsage();
      if (result.ok) {
        setUsage(result.usage);
        setError(null);
      } else {
        setError(result.error);
      }
    } catch {
      setError("Could not load usage for this account right now.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function upgrade() {
    setBusy(true);
    try {
      const result = await startPolarCheckout({ data: { plan: "pro" } });
      if (result.ok) window.location.assign(result.url);
      else toast.error(result.error);
    } catch {
      toast.error("Could not start checkout");
    } finally {
      setBusy(false);
    }
  }

  async function portal() {
    setBusy(true);
    try {
      const result = await openPolarPortal();
      if (result.ok) window.location.assign(result.url);
      else toast.error(result.error);
    } catch {
      toast.error("Could not open billing");
    } finally {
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
                  : "a member"}
              .
            </p>
          )}
          {(usage.upgradeAvailable || usage.portalAvailable) && (
            <div className="mt-5 flex flex-wrap gap-2">
              {usage.upgradeAvailable && (
                <Button size="sm" disabled={busy} onClick={() => void upgrade()}>
                  Upgrade
                </Button>
              )}
              {usage.portalAvailable && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void portal()}>
                  Manage billing
                </Button>
              )}
            </div>
          )}
        </>
      )}
      {usage?.deployment === "hosted" && usage.signedIn && <TeamOrgPanel onChange={load} />}
    </section>
  );
}

function TeamOrgPanel({ onChange }: { onChange: () => Promise<void> }) {
  const [org, setOrg] = useState<TeamOrgView | null>(null);
  const [canCreate, setCanCreate] = useState(false);
  const [hidden, setHidden] = useState(true);
  const [name, setName] = useState("");
  const [seats, setSeats] = useState("1");
  const [member, setMember] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await getTeamOrg();
      if (!result.ok) {
        setHidden(true);
        return;
      }
      setHidden(false);
      setOrg(result.org);
      setCanCreate(result.canCreate);
      if (result.org) setSeats(String(result.org.seats));
    } catch {
      setHidden(true);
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

  const canManage = org?.yourRole === "owner" || org?.yourRole === "admin";

  return (
    <div className="mt-6 border-t border-border pt-5">
      <h3 className="text-base font-medium tracking-tight">Team organization</h3>
      {!org && canCreate && (
        <form
          className="mt-3 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() =>
              createTeamOrg({ data: { name: name || undefined, seats: Number(seats) || 1 } }),
            );
          }}
        >
          <p className="text-sm text-muted">
            Create a team to share sandbox runs across seats. You become the owner.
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
          <div>
            <label htmlFor="team-org-seats" className="text-sm text-fg">
              Seats
            </label>
            <Input
              id="team-org-seats"
              className="mt-1"
              type="number"
              min={1}
              max={500}
              value={seats}
              onChange={(event) => setSeats(event.target.value)}
            />
          </div>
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
          <ul className="space-y-2" aria-label="Team members">
            {org.members.map((m) => (
              <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-fg">
                  {m.name || m.email} <span className="text-muted">({m.role})</span>
                </span>
                {canManage &&
                  m.role !== "owner" &&
                  (org.yourRole === "owner" || m.role === "member") && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void run(() => removeTeamOrgMember({ data: { member: m.userId } }))
                      }
                    >
                      Remove {m.name || m.email}
                    </Button>
                  )}
              </li>
            ))}
          </ul>
          {canManage && (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!member.trim()) return;
                void run(() => addTeamOrgMember({ data: { member: member.trim() } })).then(() =>
                  setMember(""),
                );
              }}
            >
              <label htmlFor="team-org-member" className="text-sm text-fg">
                Add a member by account email
              </label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="team-org-member"
                  type="email"
                  value={member}
                  onChange={(event) => setMember(event.target.value)}
                />
                <Button size="sm" type="submit" disabled={busy || org.availableSeats === 0}>
                  Add member
                </Button>
              </div>
              {org.availableSeats === 0 && (
                <p className="text-sm text-muted">Every seat is taken.</p>
              )}
            </form>
          )}
          {org.yourRole === "owner" && (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                void run(() => setTeamOrgSeats({ data: { seats: Number(seats) } }));
              }}
            >
              <label htmlFor="team-org-seat-count" className="text-sm text-fg">
                Seat count
              </label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="team-org-seat-count"
                  type="number"
                  min={org.minSeats}
                  max={500}
                  value={seats}
                  onChange={(event) => setSeats(event.target.value)}
                />
                <Button size="sm" type="submit" variant="outline" disabled={busy}>
                  Save seats
                </Button>
              </div>
            </form>
          )}
          {org.yourRole !== "owner" && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void run(() => leaveTeamOrg())}
            >
              Leave team
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
