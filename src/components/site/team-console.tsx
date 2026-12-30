import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  addTeamOrgMember,
  getTeamOrg,
  getTeamOrgEvents,
  leaveTeamOrg,
  removeTeamOrgMember,
  renameTeamOrg,
  setTeamOrgMemberRole,
  setTeamOrgSeats,
} from "@/lib/billing/team.api";
import type { TeamOrgMember, TeamOrgView } from "@/lib/billing/team-org.server";
import {
  eventText,
  GIVEN_ROLES,
  TEAM_ACTIONS,
  mayDo,
  mayManage,
  type GivenRole,
  type TeamAction,
  type TeamEvent,
} from "@/lib/billing/team-roles";

const card = "rounded-2xl border border-border bg-surface p-5";
const select =
  "h-10 rounded-lg border border-border bg-elevated px-3 text-sm text-fg capitalize disabled:opacity-40";
const nameOf = (member: TeamOrgMember) => member.name || member.email || "Unnamed";
/** From here on a search over the members is worth its place. */
const MANY = 8;

const WHEN = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

type Change = () => Promise<{ ok: true; org: TeamOrgView | null } | { ok: false; error: string }>;

/** /team: a company's own people, what each may do, and the log of every change. */
export function TeamConsole() {
  const [org, setOrg] = useState<TeamOrgView | null>(null);
  const [state, setState] = useState<"loading" | "ready">("loading");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The log is read again after each change.
  const [changes, setChanges] = useState(0);

  const load = useCallback(async () => {
    try {
      const result = await getTeamOrg();
      if (result.ok) {
        setOrg(result.org);
        setError(null);
      } else setError(result.error);
    } catch {
      setError("Could not load the team right now. Try again in a moment.");
    }
    setState("ready");
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(change: Change, done: string): Promise<boolean> {
    setBusy(true);
    try {
      const result = await change();
      if (!result.ok) {
        toast.error(result.error);
        // Somebody else may have changed the team, or this person's role in it.
        await load();
        return false;
      }
      setOrg(result.org);
      setChanges((n) => n + 1);
      toast.success(done);
      return true;
    } catch {
      toast.error("Could not update the team");
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading")
    return <Skeleton className="mt-8 h-64 rounded-2xl" aria-label="Loading the team" />;
  if (!org)
    return (
      <div className={`${card} mt-8`}>
        <p className="text-sm text-muted" role={error ? "alert" : undefined}>
          {error ?? "You are not in a team. Whoever has the Team plan makes one in Settings."}
        </p>
        {error ? (
          <Button size="sm" variant="outline" className="mt-4" onClick={() => void load()}>
            Try again
          </Button>
        ) : (
          <Link
            to="/settings"
            search={{ tab: "plan" }}
            className="mt-4 inline-block text-sm text-accent underline underline-offset-2"
          >
            Open Settings, Plan
          </Link>
        )}
      </div>
    );

  const role = org.yourRole;
  return (
    <div className="mt-8 space-y-6">
      <Overview org={org} busy={busy} run={run} />
      <Members org={org} busy={busy} run={run} />
      <PermissionMatrix yourRole={role} />
      {mayDo(role, "see_log") && <Log key={changes} />}
      {role !== "owner" && (
        <section className={card} aria-labelledby="team-leave">
          <h2 id="team-leave" className="text-base font-medium tracking-tight">
            Leave the team
          </h2>
          <p className="mt-1 text-sm text-muted">
            You lose what your seat gives. Your account and your projects stay as they are.
          </p>
          <Confirm
            label="Leave team"
            confirm="Yes, leave"
            busy={busy}
            onConfirm={() => run(() => leaveTeamOrg(), "You left the team")}
          />
        </section>
      )}
    </div>
  );
}

type Part = {
  org: TeamOrgView;
  busy: boolean;
  run: (change: Change, done: string) => Promise<boolean>;
};

/** A button that asks once more in its own place, for what cannot be taken back. */
function Confirm({
  label,
  name,
  confirm,
  busy,
  onConfirm,
}: {
  label: string;
  /** What a screen reader hears, where several of these stand in a list. */
  name?: string;
  confirm: string;
  busy: boolean;
  onConfirm: () => Promise<unknown>;
}) {
  const [step, setStep] = useState<"idle" | "asking" | "asked">("idle");
  if (step !== "asking")
    return (
      <Button
        size="sm"
        variant="outline"
        className="mt-3"
        aria-label={name}
        // Back to where the keyboard was, once the question is gone.
        autoFocus={step === "asked"}
        disabled={busy}
        onClick={() => setStep("asking")}
      >
        {label}
      </Button>
    );
  return (
    <span className="mt-3 inline-flex gap-2">
      <Button
        size="sm"
        variant="danger"
        autoFocus
        disabled={busy}
        onClick={() => void onConfirm().then(() => setStep("asked"))}
      >
        {confirm}
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStep("asked")}>
        Cancel
      </Button>
    </span>
  );
}

/** How many of the team's seats are taken, as a bar and in words. */
function SeatBar({ used, seats }: { used: number; seats: number }) {
  const total = Math.max(1, seats);
  const pct = Math.min(100, Math.round((used / total) * 100));
  return (
    <div className="mt-4">
      <div
        role="progressbar"
        aria-label="Seats in use"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={Math.min(used, total)}
        aria-valuetext={`${used} of ${seats} seats in use`}
        className="h-2.5 w-full overflow-hidden rounded-full bg-elevated"
      >
        <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

const ROLE_COLUMNS = ["owner", "admin", "viewer", "member"] as const;

/** What each role may do, as #792 set it. The server decides; this only explains. */
const MATRIX: ReadonlyArray<{ label: string; allowed: readonly TeamOrgView["yourRole"][] }> = [
  { label: "See who is in the team, by name", allowed: ROLE_COLUMNS },
  { label: "See emails and the log", allowed: ["owner", "admin", "viewer"] },
  { label: "Name the team", allowed: ["owner", "admin"] },
  { label: "Add and remove members", allowed: ["owner", "admin"] },
  {
    label: "Add and remove admins and viewers, change roles, set seats",
    allowed: ["owner"],
  },
];

function PermissionMatrix({ yourRole }: { yourRole: TeamOrgView["yourRole"] }) {
  return (
    <section className={card} aria-labelledby="team-roles-heading">
      <h2 id="team-roles-heading" className="text-base font-medium tracking-tight">
        Roles and permissions
      </h2>
      <p className="mt-1 text-sm text-muted">What each role in this team can do.</p>
      <div
        role="region"
        aria-label="Roles and permissions"
        tabIndex={0}
        className="mt-4 max-w-full overflow-x-auto rounded-xl border border-border"
      >
        <table className="w-full min-w-[30rem] border-collapse text-left text-sm">
          <thead>
            <tr>
              <th
                scope="col"
                className="border-b border-border bg-elevated px-3 py-2 text-xs font-medium text-muted"
              >
                Permission
              </th>
              {ROLE_COLUMNS.map((role) => (
                <th
                  key={role}
                  scope="col"
                  className="border-b border-border bg-elevated px-3 py-2 text-xs font-medium text-muted capitalize"
                >
                  {role}
                  {role === yourRole && <span className="normal-case"> (you)</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MATRIX.map((row) => (
              <tr key={row.label}>
                <th scope="row" className="border-b border-border px-3 py-2 text-left font-normal">
                  {row.label}
                </th>
                {ROLE_COLUMNS.map((role) => {
                  const yes = row.allowed.includes(role);
                  return (
                    <td key={role} className="border-b border-border px-3 py-2">
                      <span aria-hidden="true">{yes ? "✓" : "—"}</span>
                      <span className="sr-only">{yes ? "Yes" : "No"}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Overview({ org, busy, run }: Part) {
  const [name, setName] = useState(org.name ?? "");
  const [seats, setSeats] = useState(String(org.seats));
  useEffect(() => setSeats(String(org.seats)), [org.seats]);
  const facts = [
    ["Your role", org.yourRole],
    ["Seats in use", `${org.assignedSeats} of ${org.seats}`],
    ["Sandbox runs this month", `${org.sandboxPool.used} of ${org.sandboxPool.cap}`],
  ];
  return (
    <section className={card} aria-labelledby="team-name-heading">
      <h2 id="team-name-heading" className="text-xl font-medium tracking-tight break-words">
        {org.name ?? "Your team"}
      </h2>
      <dl className="mt-4 grid gap-4 sm:grid-cols-3">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-subtle">{label}</dt>
            <dd className="mt-0.5 text-sm text-fg first-letter:capitalize">{value}</dd>
          </div>
        ))}
      </dl>
      <SeatBar used={org.assignedSeats} seats={org.seats} />
      {!org.active ? (
        <p className="mt-4 text-sm text-muted">
          The team&apos;s plan has ended, so its seats give nothing until it is renewed.
        </p>
      ) : (
        org.assignedSeats > org.seats && (
          <p className="mt-4 text-sm text-muted">
            There are more people than seats. Whoever joined last goes without one.
          </p>
        )
      )}
      {mayDo(org.yourRole, "rename") && (
        <form
          className="mt-5"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => renameTeamOrg({ data: { name } }), "Name saved");
          }}
        >
          <label htmlFor="team-name" className="text-sm text-fg">
            Team name
          </label>
          <div className="mt-1 flex gap-2">
            <Input
              id="team-name"
              className="max-w-sm"
              required
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <Button
              type="submit"
              variant="outline"
              disabled={busy || !name.trim() || name.trim() === org.name}
            >
              Save name
            </Button>
          </div>
        </form>
      )}
      {mayDo(org.yourRole, "seats") &&
        (org.seatsBySubscription ? (
          <p className="mt-5 text-sm text-muted">
            Seats come with your subscription. Add or remove them in{" "}
            <Link
              to="/settings"
              search={{ tab: "plan" }}
              className="text-accent underline underline-offset-2"
            >
              Settings, Plan
            </Link>
            , under Manage billing.
          </p>
        ) : (
          <form
            className="mt-5"
            onSubmit={(event) => {
              event.preventDefault();
              void run(() => setTeamOrgSeats({ data: { seats: Number(seats) } }), "Seats saved");
            }}
          >
            <label htmlFor="team-seats" className="text-sm text-fg">
              Seat count
            </label>
            <div className="mt-1 flex gap-2">
              <Input
                id="team-seats"
                className="max-w-28"
                type="number"
                required
                min={org.minSeats}
                max={500}
                value={seats}
                onChange={(event) => setSeats(event.target.value)}
              />
              <Button
                type="submit"
                variant="outline"
                disabled={busy || Number(seats) === org.seats}
              >
                Save seats
              </Button>
            </div>
          </form>
        ))}
    </section>
  );
}

function RoleOptions() {
  return GIVEN_ROLES.map((role) => (
    <option key={role} value={role} className="capitalize">
      {role}
    </option>
  ));
}

function Members({ org, busy, run }: Part) {
  const [find, setFind] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<GivenRole>("member");
  const mine = org.yourRole;
  const wanted = find.trim().toLowerCase();
  const shown = org.members.filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(wanted));
  const roles = mayDo(mine, "roles");
  return (
    <section className={card} aria-labelledby="team-members">
      <h2 id="team-members" className="text-base font-medium tracking-tight">
        Members
      </h2>
      {mayDo(mine, "see_people") && (
        <p className="mt-1 text-sm text-muted">
          Admins add and remove members and name the team. Viewers see this page and the log, and
          change nothing. Only the owner gives roles. Everyone here takes a seat.
        </p>
      )}
      {mayManage(mine, "member") && (
        <form
          className="mt-4"
          onSubmit={(event) => {
            event.preventDefault();
            const member = email.trim();
            if (!member) return;
            void run(() => addTeamOrgMember({ data: { member, role } }), `Added ${member}`).then(
              (added) => {
                if (added) setEmail("");
              },
            );
          }}
        >
          <label htmlFor="team-add" className="text-sm text-fg">
            Add somebody by the email of their account
          </label>
          <div className="mt-1 flex flex-wrap gap-2">
            <Input
              id="team-add"
              className="min-w-48 flex-1"
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            {roles && (
              <select
                aria-label="Role of the new member"
                className={select}
                value={role}
                onChange={(event) => setRole(event.target.value as GivenRole)}
              >
                <RoleOptions />
              </select>
            )}
            <Button type="submit" disabled={busy || org.availableSeats === 0}>
              Add
            </Button>
          </div>
          {org.availableSeats === 0 && (
            <p className="mt-2 text-sm text-muted">Every seat is taken.</p>
          )}
        </form>
      )}
      {org.members.length >= MANY && (
        <Input
          type="search"
          aria-label="Find a member"
          placeholder="Find a member"
          className="mt-4"
          value={find}
          onChange={(event) => setFind(event.target.value)}
        />
      )}
      <ul className="mt-4 divide-y divide-border" aria-label="Team members">
        {shown.map((m) => (
          <li key={m.userId} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <div className="min-w-40 flex-1">
              <p className="text-sm text-fg break-words">{nameOf(m)}</p>
              {m.email && m.name && <p className="text-xs text-muted break-all">{m.email}</p>}
              {!m.seated && <p className="text-xs text-muted">No seat</p>}
            </div>
            {roles && m.role !== "owner" ? (
              <select
                aria-label={`Role of ${nameOf(m)}`}
                className={select}
                value={m.role}
                disabled={busy}
                onChange={(event) => {
                  const next = event.target.value as GivenRole;
                  void run(
                    () => setTeamOrgMemberRole({ data: { member: m.userId, role: next } }),
                    `${nameOf(m)} is now ${next}`,
                  );
                }}
              >
                <RoleOptions />
              </select>
            ) : (
              <span className="text-sm text-muted capitalize">{m.role}</span>
            )}
            {mayManage(mine, m.role) && (
              <span className="[&>*]:mt-0">
                <Confirm
                  label="Remove"
                  name={`Remove ${nameOf(m)}`}
                  confirm={`Yes, remove ${nameOf(m)}`}
                  busy={busy}
                  onConfirm={() =>
                    run(
                      () => removeTeamOrgMember({ data: { member: m.userId } }),
                      `Removed ${nameOf(m)}`,
                    )
                  }
                />
              </span>
            )}
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="text-sm text-muted">Nobody here matches that.</p>}
    </section>
  );
}

const ACTION_LABELS: Record<TeamAction, string> = {
  created: "Team created",
  renamed: "Renamed",
  added: "Member added",
  removed: "Member removed",
  left: "Member left",
  account_deleted: "Account deleted",
  role: "Role changed",
  seats: "Seats changed",
  seats_paid: "Seats changed by subscription",
};

function Log() {
  const [events, setEvents] = useState<TeamEvent[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [action, setAction] = useState<TeamAction | "">("");
  const [q, setQ] = useState("");
  // What is typed is asked for once typing pauses, not on every key.
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(q.trim()), 300);
    return () => clearTimeout(timer);
  }, [q]);

  const read = useCallback(
    async (before?: number) => {
      setState("loading");
      try {
        const result = await getTeamOrgEvents({
          data: {
            ...(before ? { before } : {}),
            ...(action ? { action } : {}),
            ...(search ? { q: search } : {}),
          },
        });
        if (!result.ok) return setState("failed");
        setEvents((seen) => (before ? [...seen, ...result.events] : result.events));
        setNext(result.next);
        setState("ready");
      } catch {
        setState("failed");
      }
    },
    [action, search],
  );

  useEffect(() => {
    void read();
  }, [read]);

  const filtered = Boolean(action || search);

  return (
    <section className={card} aria-labelledby="team-log">
      <h2 id="team-log" className="text-base font-medium tracking-tight">
        Log
      </h2>
      <p className="mt-1 text-sm text-muted">
        Every change to this team&apos;s name, members, roles and seats, newest first. No line can
        be changed or removed here.
      </p>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-0">
          <label htmlFor="team-log-action" className="block text-sm text-fg">
            Kind of change
          </label>
          <select
            id="team-log-action"
            className={`${select} mt-1 max-w-full`}
            value={action}
            onChange={(event) => setAction(event.target.value as TeamAction | "")}
          >
            <option value="">All changes</option>
            {TEAM_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {ACTION_LABELS[a]}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0 flex-1 basis-56">
          <label htmlFor="team-log-q" className="block text-sm text-fg">
            Email of who made it or whom it was about
          </label>
          <Input
            id="team-log-q"
            type="search"
            maxLength={100}
            className="mt-1"
            value={q}
            onChange={(event) => setQ(event.target.value)}
          />
        </div>
      </div>
      {events.length > 0 && (
        <ol className="mt-4 divide-y divide-border">
          {events.map((event) => (
            <li key={event.id} className="py-2.5 text-sm">
              <p className="text-fg break-words">{eventText(event)}</p>
              {event.at && (
                <time dateTime={event.at} className="text-xs text-subtle">
                  {WHEN.format(new Date(event.at))}
                </time>
              )}
            </li>
          ))}
        </ol>
      )}
      {state === "ready" && events.length === 0 && (
        <p className="mt-4 text-sm text-muted">
          {filtered
            ? "No line of the log matches these filters."
            : "Nothing yet. The log began with this version, so older changes are not in it."}
        </p>
      )}
      {state === "failed" ? (
        <div className="mt-4" role="alert">
          <p className="text-sm text-muted">Could not load the log right now.</p>
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            onClick={() => void read(events.at(-1)?.id)}
          >
            Try again
          </Button>
        </div>
      ) : (
        next !== null && (
          <Button
            size="sm"
            variant="outline"
            className="mt-4"
            disabled={state === "loading"}
            onClick={() => void read(next)}
          >
            Show older
          </Button>
        )
      )}
    </section>
  );
}
