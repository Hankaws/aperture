/**
 * Server side of the internal company administration console (server-only).
 *
 * Deny by default. Every /api/admin/* call and the /admin page go through
 * `AdminConsole.authorize`:
 *   1. scripted cross-site or sibling-site requests are refused (the same
 *      Fetch-Metadata check server functions use), and a mutation must also
 *      carry this site's own Origin;
 *   2. a live, verified session (401 when there is none);
 *   3. a verified email and a staff role, from `staff_roles` or the owner
 *      bootstrap secret `APERTURE_ADMIN_OWNER_EMAILS` (403 otherwise);
 *   4. the permission the endpoint needs (403 otherwise).
 * A refusal body is only `{ error }`: no staff, user or audit data.
 *
 * Role changes run in one transaction with their `admin_audit_log` row, under
 * an advisory lock so two owners cannot demote each other at the same moment
 * and leave no owner.
 *
 * Never import this from client code.
 */
import { createHmac } from "node:crypto";
import type { Sql, TransactionRunner } from "../db.ts";
import { hashKey } from "../security/secrets.server.ts";
import { visitorAddress } from "../security/visitor-address.ts";
import { AdminPolicy, STAFF_ROLES, type AdminPermission, type StaffRole } from "./rbac.ts";

export const OWNER_EMAILS_ENV = "APERTURE_ADMIN_OWNER_EMAILS";

export type AdminActor = {
  userId: string;
  email: string;
  role: StaffRole;
  bootstrapped: boolean;
};

export type AdminRefusal = {
  ok: false;
  status: 400 | 401 | 403 | 404 | 409 | 503;
  error: string;
  /** Asked for the page itself: the caller's own email was never confirmed, which staff need. */
  unconfirmed?: boolean;
};
export type AdminResult<T> = ({ ok: true } & T) | AdminRefusal;

export type StaffMember = {
  userId: string;
  email: string;
  name: string;
  role: StaffRole;
  bootstrapped: boolean;
  emailVerified: boolean;
  grantedAt: string | null;
};

export type AuditEntry = {
  id: number;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
};

export type AdminDeps = {
  sql?: Sql;
  transaction?: TransactionRunner;
  env?: Record<string, string | undefined>;
};

type UserRow = {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
};

const PAGE_SIZE = 50;
const MAX_QUERY = 100;
const EMAIL_PATTERN = /^[^\s@]{1,200}@[^\s@]{1,200}$/;
/** Advisory lock key for role changes: one change at a time across servers. */
const ROLE_LOCK = 580_058;

const refuse = (status: AdminRefusal["status"], error: string): AdminRefusal => ({
  ok: false,
  status,
  error,
});

const iso = (value: Date | string | null | undefined): string | null =>
  value == null ? null : new Date(value).toISOString();

export class AdminConsole {
  // ---------------------------------------------------------------- access

  /**
   * The staff member behind this request, or a refusal. `permission` null only
   * asks for any staff role (the /admin page itself).
   */
  static async authorize(
    request: Request,
    permission: AdminPermission | null,
    options: { mutation?: boolean; deps?: AdminDeps } = {},
  ): Promise<{ ok: true; actor: AdminActor } | AdminRefusal> {
    if (!AdminConsole.sameSite(request, options.mutation === true)) return refuse(403, "Forbidden");

    let user: { id: string } | null;
    try {
      const { getSessionUser } = await import("../auth/verify.server.ts");
      user = await getSessionUser();
    } catch {
      return refuse(503, "Administration is unavailable just now.");
    }
    if (!user) return refuse(401, "Unauthorized");

    try {
      const sql = await AdminConsole.sqlFor(options.deps ?? {});
      const actor = await AdminConsole.resolveActor(sql, user.id, options.deps?.env ?? process.env);
      if (!actor && permission === null)
        return {
          ...refuse(403, "Forbidden"),
          unconfirmed: !(await AdminConsole.emailConfirmed(sql, user.id)),
        };
      if (!actor) return refuse(403, "Forbidden");
      if (permission && !AdminPolicy.can(actor.role, permission)) return refuse(403, "Forbidden");
      return { ok: true, actor };
    } catch (error) {
      console.warn("[admin] could not resolve staff role", error);
      return refuse(503, "Administration is unavailable just now.");
    }
  }

  /**
   * Same rule as `assertSameSiteRequest` in auth/isolation.server.ts, on a
   * given request: same-origin, no Fetch-Metadata (non-browser), or a
   * top-level GET navigation. A mutation also needs an Origin header equal to
   * this site's origin (or BETTER_AUTH_URL), so a form on another site cannot
   * post with the session cookie.
   */
  static sameSite(request: Request, mutation: boolean): boolean {
    const h = request.headers;
    const site = h.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") {
      const topLevelGet =
        h.get("sec-fetch-mode") === "navigate" &&
        request.method === "GET" &&
        h.get("sec-fetch-dest") !== "object" &&
        h.get("sec-fetch-dest") !== "embed";
      if (!topLevelGet) return false;
    }
    if (!mutation) return true;
    if (request.method === "GET" || request.method === "HEAD") return false;
    const origin = h.get("origin");
    if (!origin) return false;
    const allowed = new Set<string>();
    try {
      allowed.add(new URL(request.url).origin);
    } catch {
      return false;
    }
    const configured = process.env.BETTER_AUTH_URL?.trim();
    if (configured) {
      try {
        allowed.add(new URL(configured).origin);
      } catch {
        // An invalid BETTER_AUTH_URL adds nothing.
      }
    }
    return allowed.has(origin);
  }

  /** Staff role of a signed-in user, or null when they are not staff. */
  static async resolveActor(
    sql: Sql,
    userId: string,
    env: Record<string, string | undefined>,
  ): Promise<AdminActor | null> {
    const [user] = await sql<UserRow>`
      select "id", "email", "name", "emailVerified" from "user" where "id" = ${userId}
    `;
    if (!user || !user.emailVerified) return null;
    const owners = AdminPolicy.bootstrapOwnerEmails(env[OWNER_EMAILS_ENV]);
    if (AdminPolicy.isBootstrapOwner(owners, user.email, user.emailVerified))
      return { userId: user.id, email: user.email, role: "owner", bootstrapped: true };
    const [row] = await sql<{ role: string }>`
      select role from staff_roles where user_id = ${userId}
    `;
    if (!row || !AdminPolicy.isRole(row.role)) return null;
    return { userId: user.id, email: user.email, role: row.role, bootstrapped: false };
  }

  /** Said to its owner only, and the same whether or not the address is one of an owner. */
  static async emailConfirmed(sql: Sql, userId: string): Promise<boolean> {
    const [user] = await sql<Pick<UserRow, "emailVerified">>`
      select "emailVerified" from "user" where "id" = ${userId}
    `;
    return user?.emailVerified === true;
  }

  /** What the /admin page may know about its visitor. Never staff data for non-staff. */
  static async pageState(
    request: Request,
    deps: AdminDeps = {},
  ): Promise<
    | { state: "signed-out" }
    | { state: "denied"; unconfirmed: boolean }
    | { state: "unavailable" }
    | {
        state: "staff";
        role: StaffRole;
        email: string;
        bootstrapped: boolean;
        permissions: readonly AdminPermission[];
      }
  > {
    const result = await AdminConsole.authorize(request, null, { deps });
    if (result.ok)
      return {
        state: "staff",
        role: result.actor.role,
        email: result.actor.email,
        bootstrapped: result.actor.bootstrapped,
        permissions: AdminPolicy.permissionsOf(result.actor.role),
      };
    if (result.status === 401) return { state: "signed-out" };
    if (result.status === 403) return { state: "denied", unconfirmed: result.unconfirmed === true };
    return { state: "unavailable" };
  }

  // ---------------------------------------------------------------- reads

  static async overview(sql: Sql, env: Record<string, string | undefined>) {
    const [users] = await sql<{ n: number }>`select count(*)::int as n from "user"`;
    // _migrations is made by the migrator, not by a migration file.
    const [tracked] = await sql<{ present: boolean }>`
      select to_regclass('public._migrations') is not null as present
    `;
    const [migrations] = tracked?.present
      ? await sql<{ name: string }>`select name from _migrations order by name desc limit 1`
      : [];
    const staff = await AdminConsole.staff(sql, env);
    const byRole = Object.fromEntries(STAFF_ROLES.map((role) => [role, 0])) as Record<
      StaffRole,
      number
    >;
    for (const member of staff) byRole[member.role] += 1;
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const events = await sql<{ event: string; n: number }>`
      select event, sum(n)::int as n from event_counts where day >= ${since}::date
       group by event order by event
    `;
    return {
      users: users?.n ?? 0,
      latestMigration: migrations?.name ?? null,
      staffByRole: byRole,
      bootstrapOwnersConfigured: AdminPolicy.bootstrapOwnerEmails(env[OWNER_EMAILS_ENV]).size,
      usageLast30Days: events.map((row) => ({ event: row.event, count: row.n })),
    };
  }

  /** Staff directory: stored roles plus bootstrapped owners without a row. */
  static async staff(sql: Sql, env: Record<string, string | undefined>): Promise<StaffMember[]> {
    const owners = AdminPolicy.bootstrapOwnerEmails(env[OWNER_EMAILS_ENV]);
    const rows = await sql<UserRow & { role: string | null; created_at: Date | string | null }>`
      select u."id", u."email", u."name", u."emailVerified", s.role, s.created_at
        from "user" u
        left join staff_roles s on s.user_id = u."id"
       where s.user_id is not null
          or (u."emailVerified" and lower(u."email") = any(${[...owners]}::text[]))
       order by lower(u."email")
       limit 500
    `;
    const members: StaffMember[] = [];
    for (const row of rows) {
      const bootstrapped = AdminPolicy.isBootstrapOwner(owners, row.email, row.emailVerified);
      const role = bootstrapped ? "owner" : AdminPolicy.isRole(row.role) ? row.role : null;
      if (!role) continue;
      members.push({
        userId: row.id,
        email: row.email,
        name: row.name,
        role,
        bootstrapped,
        emailVerified: row.emailVerified,
        grantedAt: iso(row.created_at),
      });
    }
    return members;
  }

  /** Read-only user and seat directory. Never keys, tokens, hashes or secrets. */
  static async users(sql: Sql, query: string) {
    const q = query.trim().slice(0, MAX_QUERY);
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await sql<{
      id: string;
      email: string;
      name: string;
      emailVerified: boolean;
      createdAt: Date | string;
      plan: string | null;
      org_id: string | null;
      org_name: string | null;
      seat_role: string | null;
    }>`
      select u."id", u."email", u."name", u."emailVerified", u."createdAt",
             s.plan, m.org_id, o.name as org_name, m.role as seat_role
        from "user" u
        left join user_settings s on s.user_id = u."id"
        left join billing_org_members m on m.user_id = u."id"
        left join billing_orgs o on o.id = m.org_id
       where ${q} = '' or u."email" ilike ${like} or u."name" ilike ${like}
       order by u."createdAt" desc
       limit ${PAGE_SIZE}
    `;
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      emailVerified: row.emailVerified,
      createdAt: iso(row.createdAt),
      plan: row.plan ?? "hobby",
      seat: row.org_id ? { orgId: row.org_id, orgName: row.org_name, role: row.seat_role } : null,
    }));
  }

  /** Read-only billing orgs, seat counts and recent webhook delivery outcomes. */
  static async billing(sql: Sql) {
    const orgs = await sql<{
      id: string;
      name: string | null;
      seats: number;
      members: number;
      created_at: Date | string;
    }>`
      select o.id, o.name, o.seats, o.created_at,
             (select count(*)::int from billing_org_members m where m.org_id = o.id) as members
        from billing_orgs o
       order by o.created_at desc
       limit ${PAGE_SIZE}
    `;
    const deliveries = await sql<{
      provider: string;
      event_type: string;
      outcome: string;
      received_at: Date | string;
    }>`
      select provider, event_type, outcome, received_at
        from billing_webhook_deliveries
       order by received_at desc
       limit ${PAGE_SIZE}
    `;
    const outcomes = await sql<{ outcome: string; n: number }>`
      select outcome, count(*)::int as n from billing_webhook_deliveries
       where received_at >= now() - interval '7 days'
       group by outcome order by outcome
    `;
    return {
      orgs: orgs.map((org) => ({
        id: org.id,
        name: org.name,
        seats: org.seats,
        members: org.members,
        createdAt: iso(org.created_at),
      })),
      deliveries: deliveries.map((d) => ({
        provider: d.provider,
        eventType: d.event_type,
        outcome: d.outcome,
        receivedAt: iso(d.received_at),
      })),
      outcomesLast7Days: outcomes.map((o) => ({ outcome: o.outcome, count: o.n })),
    };
  }

  static async audit(sql: Sql, before: number | null): Promise<AuditEntry[]> {
    const rows = await sql<{
      id: number;
      actor_email: string;
      actor_role: string;
      action: string;
      target_type: string;
      target_id: string | null;
      before_json: unknown;
      after_json: unknown;
      created_at: Date | string;
    }>`
      select id, actor_email, actor_role, action, target_type, target_id,
             before_json, after_json, created_at
        from admin_audit_log
       where ${before}::bigint is null or id < ${before}::bigint
       order by id desc
       limit ${PAGE_SIZE}
    `;
    return rows.map((row) => ({
      id: Number(row.id),
      actorEmail: row.actor_email,
      actorRole: row.actor_role,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      before: row.before_json,
      after: row.after_json,
      createdAt: iso(row.created_at) ?? "",
    }));
  }

  // ---------------------------------------------------------------- writes

  /** Validates a role-change body: `{ email, role }`, role null to revoke. */
  static parseRoleChange(
    body: unknown,
    revoke: boolean,
  ): { ok: true; email: string; role: StaffRole | null } | AdminRefusal {
    if (typeof body !== "object" || body === null || Array.isArray(body))
      return refuse(400, "Send a JSON object.");
    const { email, role } = body as { email?: unknown; role?: unknown };
    if (typeof email !== "string" || !EMAIL_PATTERN.test(email.trim()))
      return refuse(400, "Enter a valid email address.");
    if (revoke) return { ok: true, email: email.trim().toLowerCase(), role: null };
    if (!AdminPolicy.isRole(role)) return refuse(400, "Choose a valid role.");
    return { ok: true, email: email.trim().toLowerCase(), role };
  }

  /**
   * Assign, change or revoke (role null) a staff role by email, and write the
   * audit row in the same transaction. The actor is resolved again inside the
   * transaction, so a role taken away a moment ago cannot still be used.
   */
  static async changeRole(
    actor: AdminActor,
    change: { email: string; role: StaffRole | null },
    context: { ipHash: string | null },
    deps: AdminDeps = {},
  ): Promise<AdminResult<{ member: { email: string; role: StaffRole | null } }>> {
    const env = deps.env ?? process.env;
    const run = await AdminConsole.transactionFor(deps);
    try {
      return await run(async (tx) => {
        await tx`select pg_advisory_xact_lock(${ROLE_LOCK})`;
        const fresh = await AdminConsole.resolveActor(tx, actor.userId, env);
        if (!fresh) return refuse(403, "Forbidden");

        const email = change.email.trim().toLowerCase();
        const matches = await tx<UserRow>`
          select "id", "email", "name", "emailVerified" from "user"
           where lower("email") = ${email}
           limit 2
        `;
        if (matches.length === 0) return refuse(404, "No account uses that email.");
        if (matches.length > 1) return refuse(409, "More than one account uses that email.");
        const target = matches[0]!;
        const owners = AdminPolicy.bootstrapOwnerEmails(env[OWNER_EMAILS_ENV]);
        const targetBootstrapped = AdminPolicy.isBootstrapOwner(
          owners,
          target.email,
          target.emailVerified,
        );
        const [existing] = await tx<{ role: string }>`
          select role from staff_roles where user_id = ${target.id} for update
        `;
        const stored = existing && AdminPolicy.isRole(existing.role) ? existing.role : null;
        const current: StaffRole | null = targetBootstrapped ? "owner" : stored;

        if (targetBootstrapped)
          return refuse(403, "Owners set by APERTURE_ADMIN_OWNER_EMAILS cannot be changed here.");
        if (
          !AdminPolicy.canManageRole(fresh.role, {
            current,
            next: change.role,
            targetBootstrapped,
          })
        )
          return refuse(403, "Your role cannot make that change.");
        if (change.role !== null && !target.emailVerified)
          return refuse(409, "That account has not verified its email.");

        // Never leave the console without an owner.
        if (current === "owner" && change.role !== "owner") {
          const ownersLeft = await AdminConsole.countOwners(tx, owners, target.id);
          if (ownersLeft === 0) return refuse(409, "The last owner cannot be demoted or removed.");
        }

        if (change.role === null) {
          await tx`delete from staff_roles where user_id = ${target.id}`;
        } else {
          await tx`
            insert into staff_roles (user_id, role, granted_by)
            values (${target.id}, ${change.role}, ${fresh.userId})
            on conflict (user_id) do update
              set role = excluded.role, granted_by = excluded.granted_by, updated_at = now()
          `;
        }

        const action =
          change.role === null
            ? "staff.role.revoke"
            : stored === null
              ? "staff.role.grant"
              : "staff.role.change";
        await tx`
          insert into admin_audit_log
            (actor_user_id, actor_email, actor_role, action, target_type, target_id,
             before_json, after_json, ip_hash)
          values
            (${fresh.userId}, ${fresh.email}, ${fresh.role}, ${action}, 'user', ${target.id},
             ${JSON.stringify({ role: stored })}::jsonb,
             ${JSON.stringify({ role: change.role })}::jsonb,
             ${context.ipHash})
        `;
        return { ok: true as const, member: { email: target.email, role: change.role } };
      });
    } catch (error) {
      console.warn("[admin] role change failed", error);
      return refuse(503, "The change could not be saved.");
    }
  }

  /** Effective owners other than `exceptUserId`: stored owners and bootstrapped owners. */
  private static async countOwners(
    sql: Sql,
    owners: ReadonlySet<string>,
    exceptUserId: string,
  ): Promise<number> {
    const [row] = await sql<{ n: number }>`
      select count(*)::int as n from "user" u
       where u."id" <> ${exceptUserId}
         and u."emailVerified"
         and (
           lower(u."email") = any(${[...owners]}::text[])
           or exists (select 1 from staff_roles s where s.user_id = u."id" and s.role = 'owner')
         )
    `;
    return row?.n ?? 0;
  }

  /**
   * A keyed code of the caller's address, as the limits read it, so the audit log keeps no address.
   * It tells whether two changes came from one place. The key is this server's own.
   */
  static ipHash(request: Request, key: Buffer = hashKey()): string | null {
    const visitor = visitorAddress(request.headers);
    if (!visitor) return null;
    return createHmac("sha256", key)
      .update(`admin-audit ${visitor.address}`)
      .digest("hex")
      .slice(0, 32);
  }

  // ---------------------------------------------------------------- plumbing

  static async sqlFor(deps: AdminDeps): Promise<Sql> {
    return deps.sql ?? (await (await import("../db.ts")).getSql());
  }

  private static async transactionFor(deps: AdminDeps): Promise<TransactionRunner> {
    if (deps.transaction) return deps.transaction;
    if (deps.sql) {
      const sql = deps.sql;
      return (fn) => fn(sql);
    }
    return (await import("../db.ts")).withTransaction;
  }
}

/** JSON response for an admin API, never cached. */
export function adminJson(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store", "x-robots-tag": "noindex" },
  });
}

export function adminRefusal(refusal: AdminRefusal): Response {
  return adminJson({ error: refusal.error }, refusal.status);
}
