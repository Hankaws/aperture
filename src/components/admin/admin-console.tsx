import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  CreditCard,
  History,
  LayoutDashboard,
  RefreshCw,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ADMIN_PERMISSIONS,
  AdminPolicy,
  PERMISSION_LABELS,
  ROLE_LABELS,
  STAFF_ROLES,
  type AdminPermission,
  type StaffRole,
} from "@/lib/admin/rbac";
import type { AdminPageState } from "@/lib/admin/page.api";
import { cn } from "@/lib/utils";
import { Notice, Panel, RoleBadge, TableBox, Td, Th } from "./admin-ui";
import { AdminUi } from "./admin-format";

type Staff = Extract<AdminPageState, { state: "staff" }>;
type TabId = "overview" | "team" | "users" | "billing" | "audit";

const TABS: Array<{
  id: TabId;
  label: string;
  description: string;
  icon: LucideIcon;
  anyOf: AdminPermission[];
}> = [
  {
    id: "overview",
    label: "Overview",
    description: "Accounts, staff and recent activity.",
    icon: LayoutDashboard,
    anyOf: ["admin:read_overview"],
  },
  {
    id: "team",
    label: "Team & Roles",
    description: "Internal staff access and role permissions.",
    icon: ShieldCheck,
    anyOf: ["admin:manage_roles", "admin:read_audit"],
  },
  {
    id: "users",
    label: "Users",
    description: "Find accounts, plans and team seats.",
    icon: Users,
    anyOf: ["admin:read_users"],
  },
  {
    id: "billing",
    label: "Billing & Orgs",
    description: "Review organization seats and billing delivery outcomes.",
    icon: CreditCard,
    anyOf: ["admin:read_billing"],
  },
  {
    id: "audit",
    label: "Audit Log",
    description: "Trace recorded administration changes.",
    icon: History,
    anyOf: ["admin:read_audit"],
  },
];

type Loaded<T> = { data: T | null; error: string | null };
type RequestResult<T> = Loaded<T> & { path: string; key: number; attempt: number };

/** Loads one admin API. The server checks the permission again on every call. */
function useAdminData<T>(path: string | null, key = 0): Loaded<T> & { reload: () => void } {
  const [result, setResult] = useState<RequestResult<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((current) => current + 1), []);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const publish = (state: Loaded<T>) => {
      if (!controller.signal.aborted) setResult({ ...state, path, key, attempt });
    };
    fetch(path, {
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
        if (!res.ok || !body) publish({ data: null, error: body?.error ?? "Could not load." });
        else publish({ data: body, error: null });
      })
      .catch(() => publish({ data: null, error: "Could not load." }));
    return () => controller.abort();
  }, [path, key, attempt]);

  // Don't briefly show data (or errors) from a previous search or refresh.
  const current = result?.path === path && result.key === key && result.attempt === attempt;
  return { data: current ? result.data : null, error: current ? result.error : null, reload };
}

export function AdminConsoleView({ staff }: { staff: Staff }) {
  const tabs = TABS.filter((tab) => tab.anyOf.some((p) => staff.permissions.includes(p)));
  const [tab, setTab] = useState<TabId>(tabs[0]?.id ?? "overview");
  const active = tabs.find((t) => t.id === tab) ?? tabs[0];

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case "ArrowRight":
        next = (index + 1) % tabs.length;
        break;
      case "ArrowLeft":
        next = (index - 1 + tabs.length) % tabs.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const target = tabs[next];
    setTab(target.id);
    document.getElementById(`admin-tab-${target.id}`)?.focus();
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-wrap items-start justify-between gap-5 border-b border-border pb-6">
        <div className="min-w-0 flex-1 basis-full sm:basis-0">
          <p className="flex items-center gap-2 text-xs font-medium text-muted">
            <ShieldCheck className="size-4 shrink-0 text-accent" aria-hidden />
            Internal administration
          </p>
          <h1 className="mt-2 text-3xl font-medium tracking-tight sm:text-4xl">Company console</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            Manage staff access and review accounts, billing and recorded changes. Every request is
            permission-checked on the server.
          </p>
        </div>
        <div className="min-w-0 max-w-full rounded-xl border border-border bg-surface px-4 py-3 text-sm sm:max-w-xs">
          <p className="text-xs text-muted">Signed in as</p>
          <p className="mt-1 font-medium wrap-anywhere">{staff.email}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <RoleBadge role={staff.role} />
            {staff.bootstrapped && (
              <span className="text-xs text-muted">Set by server configuration</span>
            )}
          </div>
        </div>
      </header>

      <div
        role="tablist"
        aria-label="Administration sections"
        className="mt-6 flex flex-wrap gap-1 rounded-xl border border-border bg-surface p-1"
      >
        {tabs.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`admin-tab-${item.id}`}
            aria-selected={active?.id === item.id}
            aria-controls={`admin-panel-${item.id}`}
            tabIndex={active?.id === item.id ? 0 : -1}
            onClick={() => setTab(item.id)}
            onKeyDown={(event) => onTabKeyDown(event, index)}
            className={cn(
              "flex h-11 grow items-center justify-center gap-2 rounded-lg px-3 text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:grow-0",
              active?.id === item.id
                ? "bg-elevated font-medium text-fg shadow-sm"
                : "text-muted hover:bg-elevated hover:text-fg",
            )}
          >
            <item.icon className="size-4 shrink-0" aria-hidden />
            {item.label}
          </button>
        ))}
      </div>

      {tabs.map((item) => (
        <div
          key={item.id}
          role="tabpanel"
          id={`admin-panel-${item.id}`}
          aria-labelledby={`admin-tab-${item.id}`}
          hidden={active?.id !== item.id}
          tabIndex={0}
          className="mt-6 min-w-0 space-y-5"
        >
          {active?.id === item.id && (
            <>
              <p className="text-sm text-muted">{item.description}</p>
              {item.id === "overview" && <OverviewTab staff={staff} />}
              {item.id === "team" && <TeamTab staff={staff} />}
              {item.id === "users" && <UsersTab />}
              {item.id === "billing" && <BillingTab />}
              {item.id === "audit" && <AuditTab />}
            </>
          )}
        </div>
      ))}
    </div>
  );
}

function Loading() {
  return (
    <div role="status" className="space-y-3" aria-label="Loading administration data">
      <span className="text-sm text-muted">Loading…</span>
      <Skeleton className="h-40 rounded-xl" aria-hidden />
    </div>
  );
}

function LoadError({ error, reload }: { error: string; reload: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4">
      <p role="alert" className="min-w-0 flex-1 text-sm text-danger">
        {error}
      </p>
      <Button variant="outline" className="h-11" onClick={reload}>
        Try again
      </Button>
    </div>
  );
}

function Refresh({ reload }: { reload: () => void }) {
  return (
    <Button variant="outline" className="h-11" onClick={reload}>
      <RefreshCw className="size-4" aria-hidden />
      Refresh
    </Button>
  );
}

type Overview = {
  overview: {
    users: number;
    latestMigration: string | null;
    staffByRole: Record<StaffRole, number>;
    bootstrapOwnersConfigured: number;
    usageLast30Days: Array<{ event: string; count: number }>;
  };
};

function OverviewTab({ staff }: { staff: Staff }) {
  const { data, error, reload } = useAdminData<Overview>("/api/admin/overview");
  if (error) return <LoadError error={error} reload={reload} />;
  if (!data) return <Loading />;
  const o = data.overview;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-medium tracking-tight">At a glance</h2>
        <Refresh reload={reload} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Accounts"
          value={o.users.toLocaleString()}
          detail="Registered accounts"
          icon={Users}
        />
        <Stat
          label="Staff in directory"
          value={STAFF_ROLES.reduce(
            (sum, role) => sum + (o.staffByRole[role] ?? 0),
            0,
          ).toLocaleString()}
          detail="Up to 500 directory entries"
          icon={ShieldCheck}
        />
        <Stat
          label="Events (30 days)"
          value={o.usageLast30Days.reduce((sum, row) => sum + row.count, 0).toLocaleString()}
          detail="Aggregate counts"
          icon={Activity}
        />
        <Stat
          label="Latest migration"
          value={o.latestMigration ?? "None recorded"}
          detail="Database schema"
          icon={History}
        />
      </div>
      <Panel
        title="Staff by role"
        description="Counts from the staff directory, including verified owners set by server configuration."
      >
        <p className="mb-3 text-sm text-muted">
          {o.bootstrapOwnersConfigured.toLocaleString()} owner email configurations
        </p>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {STAFF_ROLES.map((role) => (
            <div key={role} className="rounded-xl border border-border p-3">
              <dt className="text-xs text-muted">{ROLE_LABELS[role]}</dt>
              <dd className="mt-1 text-2xl font-medium">{o.staffByRole[role] ?? 0}</dd>
            </div>
          ))}
        </dl>
      </Panel>
      <Panel title="Usage, last 30 days" description="Aggregate event counts. No personal data.">
        {o.usageLast30Days.length === 0 ? (
          <Notice>No events counted in the last 30 days.</Notice>
        ) : (
          <TableBox label="Usage counts">
            <thead>
              <tr>
                <Th>Event</Th>
                <Th>Count</Th>
              </tr>
            </thead>
            <tbody>
              {o.usageLast30Days.map((row) => (
                <tr key={row.event}>
                  <Td>{row.event}</Td>
                  <Td className="text-right tabular-nums">{row.count.toLocaleString()}</Td>
                </tr>
              ))}
            </tbody>
          </TableBox>
        )}
      </Panel>
      <Panel title="Your permissions">
        <PermissionList permissions={staff.permissions} />
      </Panel>
    </>
  );
}

function Stat({
  label,
  value,
  detail,
  icon: Icon,
}: {
  label: string;
  value: string;
  detail: string;
  icon: LucideIcon;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-surface p-4">
      <p className="flex items-center gap-2 text-xs font-medium text-muted">
        <Icon className="size-4 shrink-0" aria-hidden />
        {label}
      </p>
      <p className="mt-3 text-2xl font-medium tracking-tight wrap-anywhere tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted">{detail}</p>
    </div>
  );
}

function PermissionList({ permissions }: { permissions: readonly AdminPermission[] }) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {ADMIN_PERMISSIONS.map((p) => {
        const has = permissions.includes(p);
        return (
          <li key={p} className="flex items-start gap-2 text-sm">
            <span aria-hidden className={has ? "text-fg" : "text-muted"}>
              {has ? "✓" : "–"}
            </span>
            <span className={has ? "text-fg" : "text-muted"}>
              {PERMISSION_LABELS[p]}
              <span className="sr-only">{has ? ": allowed" : ": not allowed"}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

type StaffList = {
  staff: Array<{
    userId: string;
    email: string;
    name: string;
    role: StaffRole;
    bootstrapped: boolean;
    grantedAt: string | null;
  }>;
};

function TeamTab({ staff }: { staff: Staff }) {
  const canManage = staff.permissions.includes("admin:manage_roles");
  const [version, setVersion] = useState(0);
  const { data, error, reload } = useAdminData<StaffList>(
    canManage ? "/api/admin/staff" : null,
    version,
  );
  const assignable = AdminPolicy.assignableRoles(staff.role);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<StaffRole>(assignable[0] ?? "support");
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = useCallback(
    async (method: "POST" | "DELETE", targetEmail: string, nextRole?: StaffRole) => {
      setBusy(true);
      setMessage(null);
      try {
        const res = await fetch("/api/admin/roles", {
          method,
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            method === "DELETE" ? { email: targetEmail } : { email: targetEmail, role: nextRole },
          ),
        });
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        if (!res.ok) setMessage({ text: body?.error ?? "The change was refused.", bad: true });
        else {
          // A change to our own role can also change which sections we may see.
          // Ask the route loader to authorize again rather than retaining its previous state.
          if (targetEmail.trim().toLowerCase() === staff.email.trim().toLowerCase()) {
            window.location.reload();
            return;
          }
          setMessage({ text: "Saved and recorded in the audit log.", bad: false });
          setVersion((v) => v + 1);
        }
      } catch {
        setMessage({ text: "The change could not be sent.", bad: true });
      } finally {
        setBusy(false);
      }
    },
    [staff.email],
  );

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (email.trim()) void submit("POST", email.trim(), role);
  };

  return (
    <>
      {canManage && (
        <Panel
          title="Assign a role"
          description="By the email of an existing account with a verified email."
        >
          <form onSubmit={onSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="flex-1 text-sm">
              <span className="mb-1 block text-muted">Email</span>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="off"
                className="h-11"
                disabled={busy}
                required
              />
            </label>
            <label className="text-sm sm:w-48">
              <span className="mb-1 block text-muted">Role</span>
              <select
                aria-label="Role"
                value={role}
                disabled={busy}
                onChange={(e) => setRole(e.target.value as StaffRole)}
                className="h-11 w-full rounded-lg border border-border bg-elevated px-3 text-sm text-fg"
              >
                {assignable.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" className="h-11" disabled={busy || !email.trim()}>
              {busy ? "Saving…" : "Save role"}
            </Button>
          </form>
          {message && (
            <div className="mt-3">
              <Notice tone={message.bad ? "danger" : "muted"}>{message.text}</Notice>
            </div>
          )}
        </Panel>
      )}

      {canManage && (
        <Panel
          title="Staff directory"
          description={
            data
              ? `Showing ${data.staff.length} staff entries (up to 500).`
              : "Up to 500 staff entries."
          }
          actions={<Refresh reload={reload} />}
        >
          {error ? (
            <LoadError error={error} reload={reload} />
          ) : !data ? (
            <Loading />
          ) : data.staff.length === 0 ? (
            <Notice>No staff accounts are listed.</Notice>
          ) : (
            <TableBox label="Staff directory">
              <thead>
                <tr>
                  <Th>Person</Th>
                  <Th>Role</Th>
                  <Th>Since</Th>
                  <Th>Actions</Th>
                </tr>
              </thead>
              <tbody>
                {data.staff.map((m) => {
                  const locked =
                    m.bootstrapped ||
                    !AdminPolicy.canManageRole(staff.role, {
                      current: m.role,
                      next: null,
                      targetBootstrapped: m.bootstrapped,
                    });
                  return (
                    <tr key={m.userId}>
                      <Td>
                        <span className="block font-medium">{m.name}</span>
                        <span className="block text-muted break-all">{m.email}</span>
                      </Td>
                      <Td>
                        <RoleBadge role={m.role} />
                        {m.bootstrapped && (
                          <span className="mt-1 block text-xs text-muted">Configuration</span>
                        )}
                      </Td>
                      <Td>{AdminUi.when(m.grantedAt)}</Td>
                      <Td>
                        {locked ? (
                          <span className="text-xs text-muted">Protected</span>
                        ) : (
                          <Button
                            size="sm"
                            variant="danger"
                            className="h-11"
                            disabled={busy}
                            aria-label={`Revoke staff access for ${m.email}`}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Revoke the ${ROLE_LABELS[m.role]} role for ${m.email}? This removes their staff access and is recorded in the audit log.`,
                                )
                              ) {
                                void submit("DELETE", m.email);
                              }
                            }}
                          >
                            Revoke
                          </Button>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </TableBox>
          )}
        </Panel>
      )}

      <Panel
        title="Permission matrix"
        description="What each role can do. The server enforces this on every request."
      >
        <TableBox label="Permission matrix">
          <thead>
            <tr>
              <Th>Permission</Th>
              {STAFF_ROLES.map((r) => (
                <Th key={r}>{ROLE_LABELS[r]}</Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ADMIN_PERMISSIONS.map((p) => (
              <tr key={p}>
                <Td>{PERMISSION_LABELS[p]}</Td>
                {STAFF_ROLES.map((r) => {
                  const has = AdminPolicy.can(r, p);
                  return (
                    <Td key={r}>
                      <span aria-hidden>{has ? "✓" : "–"}</span>
                      <span className="sr-only">{has ? "Allowed" : "Not allowed"}</span>
                    </Td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </TableBox>
        <p className="mt-3 text-sm text-muted">
          Admins can assign, change and revoke Support, Billing and Analyst only. Owners set by
          server configuration cannot be changed here.
        </p>
      </Panel>
    </>
  );
}

type UserList = {
  users: Array<{
    id: string;
    email: string;
    name: string;
    emailVerified: boolean;
    createdAt: string | null;
    plan: string;
    seat: { orgId: string; orgName: string | null; role: string | null } | null;
  }>;
};

function UsersTab() {
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  const { data, error, reload } = useAdminData<UserList>(
    `/api/admin/users?q=${encodeURIComponent(applied)}`,
  );
  return (
    <Panel
      title="Users"
      description="Read-only. Keys, tokens and secrets are never shown."
      actions={<Refresh reload={reload} />}
    >
      <form
        role="search"
        className="mb-4 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(query.trim());
          reload();
        }}
      >
        <label className="flex-1">
          <span className="sr-only">Search by email or name</span>
          <Input
            type="search"
            placeholder="Search by email or name"
            value={query}
            maxLength={100}
            className="h-11"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <Button type="submit" variant="outline" className="h-11">
          Search
        </Button>
        {(query || applied) && (
          <Button
            variant="ghost"
            className="h-11"
            onClick={() => {
              setQuery("");
              setApplied("");
              reload();
            }}
          >
            Clear
          </Button>
        )}
      </form>
      {data && (
        <p role="status" className="mb-3 text-sm text-muted">
          Showing {data.users.length} {data.users.length === 1 ? "account" : "accounts"}
          {applied ? " matching your search" : ""} (up to 50, newest first).
        </p>
      )}
      {error ? (
        <LoadError error={error} reload={reload} />
      ) : !data ? (
        <Loading />
      ) : data.users.length === 0 ? (
        <Notice>No accounts match.</Notice>
      ) : (
        <TableBox label="Users">
          <thead>
            <tr>
              <Th>Account</Th>
              <Th>Plan</Th>
              <Th>Team seat</Th>
              <Th>Joined</Th>
            </tr>
          </thead>
          <tbody>
            {data.users.map((u) => (
              <tr key={u.id}>
                <Td>
                  <span className="block font-medium">{u.name}</span>
                  <span className="block text-muted break-all">{u.email}</span>
                  {!u.emailVerified && (
                    <span className="text-xs text-muted">Email not verified</span>
                  )}
                </Td>
                <Td>{u.plan}</Td>
                <Td>{u.seat ? `${u.seat.orgName ?? u.seat.orgId} · ${u.seat.role ?? ""}` : "—"}</Td>
                <Td>{AdminUi.when(u.createdAt)}</Td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
    </Panel>
  );
}

type BillingData = {
  billing: {
    orgs: Array<{
      id: string;
      name: string | null;
      seats: number;
      members: number;
      createdAt: string | null;
    }>;
    deliveries: Array<{
      provider: string;
      eventType: string;
      outcome: string;
      receivedAt: string | null;
    }>;
    outcomesLast7Days: Array<{ outcome: string; count: number }>;
  };
};

function BillingTab() {
  const { data, error, reload } = useAdminData<BillingData>("/api/admin/billing");
  if (error) return <LoadError error={error} reload={reload} />;
  if (!data) return <Loading />;
  const b = data.billing;
  return (
    <>
      <Panel
        title="Billing organizations"
        description={`Showing ${b.orgs.length} recent organizations (up to 50). Read-only.`}
        actions={<Refresh reload={reload} />}
      >
        {b.orgs.length === 0 ? (
          <Notice>No billing organizations.</Notice>
        ) : (
          <TableBox label="Billing organizations">
            <thead>
              <tr>
                <Th>Organization</Th>
                <Th>Seats</Th>
                <Th>Members</Th>
                <Th>Created</Th>
              </tr>
            </thead>
            <tbody>
              {b.orgs.map((org) => (
                <tr key={org.id}>
                  <Td>{org.name ?? org.id}</Td>
                  <Td>{org.seats}</Td>
                  <Td>{org.members}</Td>
                  <Td>{AdminUi.when(org.createdAt)}</Td>
                </tr>
              ))}
            </tbody>
          </TableBox>
        )}
      </Panel>
      <Panel
        title="Webhook deliveries"
        description={`Showing ${b.deliveries.length} recent deliveries (up to 50).`}
      >
        {b.outcomesLast7Days.length > 0 && (
          <div className="mb-4">
            <p className="mb-2 text-xs font-medium text-muted">Outcomes in the last 7 days</p>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {b.outcomesLast7Days.map((o) => (
                <div key={o.outcome} className="min-w-0 rounded-lg border border-border p-3">
                  <dt className="text-xs text-muted wrap-anywhere">{o.outcome}</dt>
                  <dd className="mt-1 text-xl font-medium tabular-nums">
                    {o.count.toLocaleString()}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        {b.deliveries.length === 0 ? (
          <Notice>No deliveries recorded.</Notice>
        ) : (
          <TableBox label="Webhook deliveries">
            <thead>
              <tr>
                <Th>Provider</Th>
                <Th>Event</Th>
                <Th>Outcome</Th>
                <Th>Received</Th>
              </tr>
            </thead>
            <tbody>
              {b.deliveries.map((d, i) => (
                <tr key={`${d.receivedAt}-${i}`}>
                  <Td>{d.provider}</Td>
                  <Td>{d.eventType}</Td>
                  <Td>{d.outcome}</Td>
                  <Td>{AdminUi.when(d.receivedAt)}</Td>
                </tr>
              ))}
            </tbody>
          </TableBox>
        )}
      </Panel>
    </>
  );
}

type AuditData = {
  entries: Array<{
    id: number;
    actorEmail: string;
    actorRole: string;
    action: string;
    targetType: string;
    targetId: string | null;
    before: unknown;
    after: unknown;
    createdAt: string;
  }>;
};

function AuditTab() {
  const [cursors, setCursors] = useState<number[]>([]);
  const before = cursors.at(-1);
  const path = before === undefined ? "/api/admin/audit" : `/api/admin/audit?before=${before}`;
  const { data, error, reload } = useAdminData<AuditData>(path);
  const last = data?.entries.at(-1);
  return (
    <Panel
      title="Audit log"
      description="Append-only. Newest first, up to 50 entries per page."
      actions={<Refresh reload={reload} />}
    >
      {error ? (
        <LoadError error={error} reload={reload} />
      ) : !data ? (
        <Loading />
      ) : data.entries.length === 0 ? (
        <Notice>{cursors.length ? "No older entries." : "No admin actions recorded yet."}</Notice>
      ) : (
        <TableBox label="Audit log">
          <thead>
            <tr>
              <Th>When</Th>
              <Th>Actor</Th>
              <Th>Action</Th>
              <Th>Target</Th>
              <Th>Before</Th>
              <Th>After</Th>
            </tr>
          </thead>
          <tbody>
            {data.entries.map((e) => (
              <tr key={e.id}>
                <Td>{AdminUi.when(e.createdAt)}</Td>
                <Td>
                  <span className="block break-all">{e.actorEmail}</span>
                  <span className="text-xs text-muted">{e.actorRole}</span>
                </Td>
                <Td>{e.action}</Td>
                <Td>
                  <span className="block">{e.targetType}</span>
                  <span className="block text-xs text-muted break-all">{e.targetId ?? ""}</span>
                </Td>
                <Td>{AdminUi.json(e.before)}</Td>
                <Td>{AdminUi.json(e.after)}</Td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm text-muted">
          Page {cursors.length + 1}
          {data ? ` · ${data.entries.length} entries` : ""}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            className="h-11"
            variant="outline"
            disabled={!cursors.length}
            onClick={() => {
              setCursors((current) => current.slice(0, -1));
              reload();
            }}
          >
            <ArrowLeft className="size-4" aria-hidden />
            Newer
          </Button>
          <Button
            className="h-11"
            variant="outline"
            disabled={data?.entries.length !== 50 || !last}
            onClick={() => {
              if (last) {
                setCursors((current) => [...current, last.id]);
                reload();
              }
            }}
          >
            Older
            <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      </div>
    </Panel>
  );
}
