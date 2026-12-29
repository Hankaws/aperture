import { useCallback, useEffect, useState, type FormEvent } from "react";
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

const TABS: Array<{ id: TabId; label: string; anyOf: AdminPermission[] }> = [
  { id: "overview", label: "Overview", anyOf: ["admin:read_overview"] },
  { id: "team", label: "Team & Roles", anyOf: ["admin:manage_roles", "admin:read_audit"] },
  { id: "users", label: "Users", anyOf: ["admin:read_users"] },
  { id: "billing", label: "Billing & Orgs", anyOf: ["admin:read_billing"] },
  { id: "audit", label: "Audit Log", anyOf: ["admin:read_audit"] },
];

type Loaded<T> = { data: T | null; error: string | null };

/** Loads one admin API. The server checks the permission again on every call. */
function useAdminData<T>(path: string | null, key = 0): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ data: null, error: null });
  useEffect(() => {
    if (!path) return;
    let alive = true;
    setState({ data: null, error: null });
    fetch(path, { credentials: "same-origin", headers: { accept: "application/json" } })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
        if (!alive) return;
        if (!res.ok || !body) setState({ data: null, error: body?.error ?? "Could not load." });
        else setState({ data: body, error: null });
      })
      .catch(() => alive && setState({ data: null, error: "Could not load." }));
    return () => {
      alive = false;
    };
  }, [path, key]);
  return state;
}

export function AdminConsoleView({ staff }: { staff: Staff }) {
  const tabs = TABS.filter((tab) => tab.anyOf.some((p) => staff.permissions.includes(p)));
  const [tab, setTab] = useState<TabId>(tabs[0]?.id ?? "overview");
  const active = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium tracking-[0.16em] text-subtle uppercase">
            Aperture administration
          </p>
          <h1 className="mt-2 text-3xl font-medium tracking-tight">Company console</h1>
          <p className="mt-2 text-sm text-muted">
            Internal staff tools. Every action is checked on the server and recorded.
          </p>
        </div>
        <div className="rounded-xl border border-border bg-surface px-4 py-3 text-sm">
          <p className="text-xs text-subtle">Signed in as</p>
          <p className="mt-0.5 font-medium break-all">{staff.email}</p>
          <p className="mt-2 flex flex-wrap items-center gap-2">
            <RoleBadge role={staff.role} />
            {staff.bootstrapped && (
              <span className="text-xs text-muted">Set by server configuration</span>
            )}
          </p>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Administration sections"
        className="mt-8 flex max-w-full gap-1 overflow-x-auto rounded-lg border border-border p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`admin-tab-${item.id}`}
            aria-selected={active === item.id}
            aria-controls={`admin-panel-${item.id}`}
            onClick={() => setTab(item.id)}
            className={cn(
              "flex h-11 shrink-0 items-center justify-center rounded-md px-3 text-sm whitespace-nowrap",
              active === item.id ? "bg-elevated text-fg" : "text-muted hover:text-fg",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={`admin-panel-${active}`}
        aria-labelledby={`admin-tab-${active}`}
        className="mt-6 space-y-6"
      >
        {active === "overview" && <OverviewTab staff={staff} />}
        {active === "team" && <TeamTab staff={staff} />}
        {active === "users" && <UsersTab />}
        {active === "billing" && <BillingTab />}
        {active === "audit" && <AuditTab />}
      </div>
    </div>
  );
}

function Loading() {
  return <Skeleton className="h-40 rounded-2xl" />;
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
  const { data, error } = useAdminData<Overview>("/api/admin/overview");
  if (error) return <Notice tone="danger">{error}</Notice>;
  if (!data) return <Loading />;
  const o = data.overview;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Accounts" value={String(o.users)} />
        <Stat label="Latest migration" value={o.latestMigration ?? "—"} />
        <Stat
          label="Staff"
          value={String(STAFF_ROLES.reduce((sum, role) => sum + (o.staffByRole[role] ?? 0), 0))}
        />
      </div>
      <Panel title="Staff by role" description="Includes owners set by server configuration.">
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
                  <Td>{row.count}</Td>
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-xl font-medium break-all">{value}</p>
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
  const { data, error } = useAdminData<StaffList>(canManage ? "/api/admin/staff" : null, version);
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
          setMessage({ text: "Saved and recorded in the audit log.", bad: false });
          setVersion((v) => v + 1);
        }
      } catch {
        setMessage({ text: "The change could not be sent.", bad: true });
      } finally {
        setBusy(false);
      }
    },
    [],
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
                required
              />
            </label>
            <label className="text-sm sm:w-48">
              <span className="mb-1 block text-muted">Role</span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as StaffRole)}
                className="h-10 w-full rounded-lg border border-border bg-elevated px-3 text-sm text-fg"
              >
                {assignable.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" disabled={busy}>
              Save role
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
        <Panel title="Staff directory">
          {error ? (
            <Notice tone="danger">{error}</Notice>
          ) : !data ? (
            <Loading />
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
                            variant="outline"
                            disabled={busy}
                            onClick={() => void submit("DELETE", m.email)}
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
  const { data, error } = useAdminData<UserList>(
    `/api/admin/users?q=${encodeURIComponent(applied)}`,
  );
  return (
    <Panel title="Users" description="Read-only. Keys, tokens and secrets are never shown.">
      <form
        role="search"
        className="mb-4 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(query);
        }}
      >
        <label className="flex-1">
          <span className="sr-only">Search by email or name</span>
          <Input
            type="search"
            placeholder="Search by email or name"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>
      {error ? (
        <Notice tone="danger">{error}</Notice>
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
  const { data, error } = useAdminData<BillingData>("/api/admin/billing");
  if (error) return <Notice tone="danger">{error}</Notice>;
  if (!data) return <Loading />;
  const b = data.billing;
  return (
    <>
      <Panel title="Billing organizations" description="Read-only.">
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
      <Panel title="Webhook deliveries" description="Recent billing webhook outcomes.">
        {b.outcomesLast7Days.length > 0 && (
          <p className="mb-3 text-sm text-muted">
            Last 7 days: {b.outcomesLast7Days.map((o) => `${o.outcome} ${o.count}`).join(", ")}
          </p>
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
  const { data, error } = useAdminData<AuditData>("/api/admin/audit");
  if (error) return <Notice tone="danger">{error}</Notice>;
  if (!data) return <Loading />;
  return (
    <Panel title="Audit log" description="Append-only. Newest first.">
      {data.entries.length === 0 ? (
        <Notice>No admin actions recorded yet.</Notice>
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
    </Panel>
  );
}
