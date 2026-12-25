/**
 * Phase 7.5: Team billing org seat management (server-side).
 *
 * A Team billing org (`billing_orgs`, migration 0022) pools sandbox runs:
 * 200 per seat, shared by everyone whose `user_settings.billing_org_id`
 * points at it. This module administers who holds those seats
 * (`billing_org_members`, migration 0057): creating an org, viewing it,
 * adding and removing members, changing roles, changing the seat count, and
 * leaving.
 *
 * Rules:
 * - Team org billing is a hosted commercial capability. Unless the deployment
 *   sets `APERTURE_DEPLOYMENT_MODE=hosted`, every call answers
 *   `not_available` without touching the database, so self-hosted /
 *   open-source mode is unchanged.
 * - Only the signed-in caller's own org is ever read or changed. No call takes
 *   an org id, so one org cannot reach another.
 * - Owners and admins add and remove members; only the owner changes roles or
 *   the seat count. Members can view the org and leave it.
 * - Seats: at least `TEAM_ORG_MIN_SEATS` (1 until the owner confirms the
 *   launch minimum), at most `TEAM_ORG_MAX_SEATS`, never fewer than the seats
 *   already assigned, and never more members than seats.
 * - Anonymous visitors, deleted accounts, and accounts being deleted are
 *   refused. Creating an org and adding members need an effective Team plan;
 *   viewing, removing, leaving, and lowering seats stay possible after a
 *   downgrade so a lapsed team can still tidy up.
 * - Any lookup or write failure fails closed as `org_unavailable`, and no
 *   refusal includes database or billing internals.
 */
import { ANONYMOUS_POOL_ID, isVisitorUserId } from "../auth/visitor.ts";
import type { Sql, TransactionRunner } from "../db.ts";
import { deploymentMode } from "./entitlements.ts";
import { effectivePlan, type BillingRow } from "./subscription.ts";

/** Smallest seat count an org may have. The owner confirms the launch minimum. */
export const TEAM_ORG_MIN_SEATS = 1;
/** Largest seat count this deployment stores for one org. */
export const TEAM_ORG_MAX_SEATS = 500;
const MAX_ORG_NAME = 80;
const SAFE_ID_PATTERN = /^[a-zA-Z0-9_:@.-]{1,200}$/;

export type TeamOrgRole = "owner" | "admin" | "member";

export type TeamOrgErrorCode =
  | "not_available"
  | "auth_required"
  | "account_unavailable"
  | "team_plan_required"
  | "already_in_org"
  | "not_in_org"
  | "forbidden"
  | "member_not_found"
  | "member_unavailable"
  | "member_in_other_org"
  | "seat_limit_reached"
  | "seats_below_assigned"
  | "invalid_seats"
  | "invalid_name"
  | "invalid_role"
  | "owner_must_transfer"
  | "rate_limited"
  | "org_unavailable";

export type TeamOrgFailure = { ok: false; code: TeamOrgErrorCode; error: string };

export type TeamOrgMember = {
  userId: string;
  name: string;
  email: string;
  role: TeamOrgRole;
  joinedAt: string | null;
};

export type TeamOrgView = {
  id: string;
  name: string | null;
  seats: number;
  assignedSeats: number;
  availableSeats: number;
  minSeats: number;
  /** Pooled sandbox runs: 200 per seat for a Team org. */
  sandboxPool: { used: number; cap: number; period: string };
  yourRole: TeamOrgRole;
  members: TeamOrgMember[];
};

export type TeamOrgResult =
  { ok: true; org: TeamOrgView | null; canCreate: boolean } | TeamOrgFailure;
export type TeamOrgMutationResult = { ok: true; org: TeamOrgView | null } | TeamOrgFailure;

export type TeamOrgDeps = {
  env?: Record<string, string | undefined>;
  sql?: Sql;
  transaction?: TransactionRunner;
  now?: () => Date;
  newId?: () => string;
};

const MESSAGES: Record<TeamOrgErrorCode, string> = {
  not_available: "Team organizations are only available on the hosted service.",
  auth_required: "Team organizations need an account. Sign in first.",
  account_unavailable: "This account is not available.",
  team_plan_required: "Team organizations need the Team plan.",
  already_in_org: "This account already belongs to a team organization.",
  not_in_org: "This account does not belong to a team organization.",
  forbidden: "Only the team owner or an admin can do that.",
  member_not_found: "No member of this team matches that.",
  member_unavailable: "That account can't be added to this team.",
  member_in_other_org: "That account already belongs to a team organization.",
  seat_limit_reached: "Every seat in this team is taken. Add seats before adding members.",
  seats_below_assigned: "Remove members before lowering the seat count below the seats in use.",
  invalid_seats: `Seats must be a whole number from ${TEAM_ORG_MIN_SEATS} to ${TEAM_ORG_MAX_SEATS}.`,
  invalid_name: `The team name must be 1 to ${MAX_ORG_NAME} characters.`,
  invalid_role: "A member's role is admin or member.",
  owner_must_transfer: "The team owner can't be removed or leave while others are in the team.",
  rate_limited: "Too many requests. Try again in a moment.",
  org_unavailable: "Could not load the team organization right now. Try again in a moment.",
};

function fail(code: TeamOrgErrorCode): TeamOrgFailure {
  return { ok: false, code, error: MESSAGES[code] };
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function isSignedInAccount(userId: string): boolean {
  const id = userId.trim();
  return (
    Boolean(id) &&
    id === userId &&
    id !== ANONYMOUS_POOL_ID &&
    !isVisitorUserId(id) &&
    SAFE_ID_PATTERN.test(id)
  );
}

function asInt(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function isoOf(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") {
    const t = Date.parse(value);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  return null;
}

function isRole(value: unknown): value is TeamOrgRole {
  return value === "owner" || value === "admin" || value === "member";
}

async function sqlFor(deps: TeamOrgDeps): Promise<Sql> {
  return deps.sql ?? (await (await import("../db.ts")).getSql());
}

async function transactionFor(deps: TeamOrgDeps): Promise<TransactionRunner> {
  if (deps.transaction) return deps.transaction;
  if (deps.sql) {
    // A caller-supplied database without a transaction runner (tests): run inline.
    const sql = deps.sql;
    return (fn) => fn(sql);
  }
  return (await import("../db.ts")).withTransaction;
}

/** Deletion fence, deleting claim, and effective plan for one account. */
async function accountState(
  sql: Sql,
  userId: string,
  now: Date,
): Promise<{ ok: true; plan: ReturnType<typeof effectivePlan> } | TeamOrgFailure> {
  const [fence] = await sql<{ deleted: boolean }>`
    select aperture_account_deleted(${userId}) as deleted
  `;
  if (fence?.deleted) return fail("account_unavailable");
  const rows = await sql<BillingRow & { billing_operation_kind: string | null }>`
    select plan, billing_subscription_id, billing_status, billing_period_end,
           billing_cancel_at, billing_past_due_since, billing_operation_kind
      from user_settings
     where user_id = ${userId}
  `;
  const row = rows[0];
  if (row?.billing_operation_kind === "delete") return fail("account_unavailable");
  return { ok: true, plan: effectivePlan(row ?? null, now.getTime()) };
}

type MembershipRow = { org_id: string; role: string };

async function membershipOf(sql: Sql, userId: string): Promise<MembershipRow | null> {
  const rows = await sql<MembershipRow>`
    select org_id, role from billing_org_members where user_id = ${userId}
  `;
  return rows[0] ?? null;
}

function monthStamp(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function loadOrgView(
  sql: Sql,
  orgId: string,
  yourRole: TeamOrgRole,
  now: Date,
): Promise<TeamOrgView | null> {
  const orgs = await sql<{
    id: string;
    name: string | null;
    seats: unknown;
    sandbox_runs_used: unknown;
    sandbox_run_period: string | null;
  }>`
    select id, name, seats, sandbox_runs_used, sandbox_run_period
      from billing_orgs where id = ${orgId}
  `;
  const org = orgs[0];
  if (!org) return null;
  const members = await sql<{
    user_id: string;
    role: string;
    created_at: unknown;
    name: string | null;
    email: string | null;
  }>`
    select m.user_id, m.role, m.created_at, u."name" as name, u."email" as email
      from billing_org_members m
      join "user" u on u."id" = m.user_id
     where m.org_id = ${orgId}
     order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end, m.created_at, m.user_id
  `;
  const seats = Math.max(1, asInt(org.seats, 1));
  const period = monthStamp(now);
  const used = org.sandbox_run_period === period ? Math.max(0, asInt(org.sandbox_runs_used, 0)) : 0;
  const { sandboxAllowance, planById } = await import("./plans.ts");
  return {
    id: org.id,
    name: org.name ?? null,
    seats,
    assignedSeats: members.length,
    availableSeats: Math.max(0, seats - members.length),
    minSeats: TEAM_ORG_MIN_SEATS,
    sandboxPool: { used, cap: sandboxAllowance(planById("team"), seats), period },
    yourRole,
    members: members.map((m) => ({
      userId: m.user_id,
      name: m.name ?? "",
      email: m.email ?? "",
      role: isRole(m.role) ? m.role : "member",
      joinedAt: isoOf(m.created_at),
    })),
  };
}

function gate(deps: TeamOrgDeps, userId: string): TeamOrgFailure | null {
  const env = deps.env ?? process.env;
  if (deploymentMode(env) !== "hosted") return fail("not_available");
  if (env.VITE_AUTH_ENABLED?.trim() === "false") return fail("auth_required");
  if (!isSignedInAccount(userId)) return fail("auth_required");
  return null;
}

/** The signed-in user's own team org, or null when they belong to none. */
export async function getTeamOrg(userId: string, deps: TeamOrgDeps = {}): Promise<TeamOrgResult> {
  const refused = gate(deps, userId);
  if (refused) return refused;
  try {
    const sql = await sqlFor(deps);
    const now = (deps.now ?? (() => new Date()))();
    const account = await accountState(sql, userId, now);
    if (!account.ok) return account;
    const membership = await membershipOf(sql, userId);
    if (!membership || !isRole(membership.role)) {
      return { ok: true, org: null, canCreate: account.plan === "team" };
    }
    const org = await loadOrgView(sql, membership.org_id, membership.role, now);
    return { ok: true, org, canCreate: false };
  } catch {
    return fail("org_unavailable");
  }
}

function cleanName(raw: string | undefined): { ok: true; name: string | null } | TeamOrgFailure {
  if (raw === undefined) return { ok: true, name: null };
  const name = raw.trim();
  if (!name) return { ok: true, name: null };
  if (name.length > MAX_ORG_NAME || hasControlChar(name)) {
    return fail("invalid_name");
  }
  return { ok: true, name };
}

function validSeats(seats: number): boolean {
  return Number.isInteger(seats) && seats >= TEAM_ORG_MIN_SEATS && seats <= TEAM_ORG_MAX_SEATS;
}

/** Create a team org owned by the signed-in Team account. */
export async function createTeamOrg(
  userId: string,
  input: { name?: string; seats?: number } = {},
  deps: TeamOrgDeps = {},
): Promise<TeamOrgMutationResult> {
  const refused = gate(deps, userId);
  if (refused) return refused;
  const name = cleanName(input.name);
  if (!name.ok) return name;
  const seats = input.seats ?? TEAM_ORG_MIN_SEATS;
  if (!validSeats(seats)) return fail("invalid_seats");
  try {
    const run = await transactionFor(deps);
    const now = (deps.now ?? (() => new Date()))();
    const orgId = (deps.newId ?? (() => `org_${crypto.randomUUID()}`))();
    return await run(async (tx) => {
      const account = await accountState(tx, userId, now);
      if (!account.ok) return account;
      if (account.plan !== "team") return fail("team_plan_required");
      // Serialize concurrent creates by the same account.
      await tx`select user_id from user_settings where user_id = ${userId} for update`;
      if (await membershipOf(tx, userId)) return fail("already_in_org");
      const linked = await tx<{ billing_org_id: string | null }>`
        select billing_org_id from user_settings where user_id = ${userId}
      `;
      if (linked[0]?.billing_org_id) return fail("already_in_org");
      const exists = await tx<{ id: string }>`select "id" as id from "user" where "id" = ${userId}`;
      if (!exists[0]) return fail("account_unavailable");
      await tx`
        insert into billing_orgs (id, seats, name) values (${orgId}, ${seats}, ${name.name})
      `;
      await tx`
        insert into billing_org_members (org_id, user_id, role) values (${orgId}, ${userId}, 'owner')
      `;
      await tx`
        insert into user_settings (user_id, billing_org_id) values (${userId}, ${orgId})
        on conflict (user_id) do update set billing_org_id = ${orgId}, updated_at = now()
      `;
      const org = await loadOrgView(tx, orgId, "owner", now);
      return { ok: true, org };
    });
  } catch {
    return fail("org_unavailable");
  }
}

type Actor = { orgId: string; role: TeamOrgRole };

async function actorOf(sql: Sql, userId: string): Promise<Actor | TeamOrgFailure> {
  const membership = await membershipOf(sql, userId);
  if (!membership || !isRole(membership.role)) return fail("not_in_org");
  return { orgId: membership.org_id, role: membership.role };
}

function isActor(value: Actor | TeamOrgFailure): value is Actor {
  return "orgId" in value;
}

/** Lock the org row so seat checks and member changes do not race. */
async function lockOrg(sql: Sql, orgId: string): Promise<number | null> {
  const rows = await sql<{ seats: unknown }>`
    select seats from billing_orgs where id = ${orgId} for update
  `;
  return rows[0] ? Math.max(1, asInt(rows[0].seats, 1)) : null;
}

async function assignedCount(sql: Sql, orgId: string): Promise<number> {
  const rows = await sql<{ n: unknown }>`
    select count(*)::int as n from billing_org_members where org_id = ${orgId}
  `;
  return asInt(rows[0]?.n, 0);
}

/** Find a member of this org by account id or email. Never looks outside the org. */
async function memberInOrg(
  sql: Sql,
  orgId: string,
  member: string,
): Promise<{ user_id: string; role: TeamOrgRole } | null> {
  const needle = member.trim();
  if (!needle) return null;
  const rows = await sql<{ user_id: string; role: string }>`
    select m.user_id, m.role
      from billing_org_members m
      join "user" u on u."id" = m.user_id
     where m.org_id = ${orgId}
       and (m.user_id = ${needle} or lower(u."email") = lower(${needle}))
  `;
  const row = rows[0];
  return row && isRole(row.role) ? { user_id: row.user_id, role: row.role } : null;
}

/** Add an existing account (by id or email) to the caller's org. Owner or admin only. */
export async function addTeamOrgMember(
  userId: string,
  input: { member: string; role?: "admin" | "member" },
  deps: TeamOrgDeps = {},
): Promise<TeamOrgMutationResult> {
  const refused = gate(deps, userId);
  if (refused) return refused;
  const role = input.role ?? "member";
  if (role !== "admin" && role !== "member") return fail("invalid_role");
  try {
    const run = await transactionFor(deps);
    const now = (deps.now ?? (() => new Date()))();
    return await run(async (tx) => {
      const account = await accountState(tx, userId, now);
      if (!account.ok) return account;
      const actor = await actorOf(tx, userId);
      if (!isActor(actor)) return actor;
      if (actor.role === "member") return fail("forbidden");
      if (role === "admin" && actor.role !== "owner") return fail("forbidden");
      if (account.plan !== "team") return fail("team_plan_required");
      const seats = await lockOrg(tx, actor.orgId);
      if (seats === null) return fail("not_in_org");

      const needle = input.member.trim();
      if (!needle) return fail("member_unavailable");
      const targets = await tx<{ id: string }>`
        select "id" as id from "user"
         where "id" = ${needle} or lower("email") = lower(${needle})
         limit 2
      `;
      const target = targets.length === 1 ? targets[0]!.id : null;
      if (!target || !isSignedInAccount(target)) return fail("member_unavailable");
      if (target === userId) return fail("already_in_org");
      const targetState = await accountState(tx, target, now);
      if (!targetState.ok) return fail("member_unavailable");
      const targetMembership = await membershipOf(tx, target);
      const linked = await tx<{ billing_org_id: string | null }>`
        select billing_org_id from user_settings where user_id = ${target}
      `;
      if (targetMembership?.org_id === actor.orgId) return fail("already_in_org");
      if (targetMembership || linked[0]?.billing_org_id) return fail("member_in_other_org");
      if ((await assignedCount(tx, actor.orgId)) >= seats) return fail("seat_limit_reached");

      await tx`
        insert into billing_org_members (org_id, user_id, role) values (${actor.orgId}, ${target}, ${role})
      `;
      await tx`
        insert into user_settings (user_id, billing_org_id) values (${target}, ${actor.orgId})
        on conflict (user_id) do update set billing_org_id = ${actor.orgId}, updated_at = now()
      `;
      return { ok: true, org: await loadOrgView(tx, actor.orgId, actor.role, now) };
    });
  } catch {
    return fail("org_unavailable");
  }
}

async function detach(sql: Sql, orgId: string, memberId: string): Promise<void> {
  await sql`
    delete from billing_org_members where org_id = ${orgId} and user_id = ${memberId}
  `;
  await sql`
    update user_settings set billing_org_id = null, updated_at = now()
     where user_id = ${memberId} and billing_org_id = ${orgId}
  `;
}

/** Remove a member from the caller's org. Owner or admin; admins remove members only. */
export async function removeTeamOrgMember(
  userId: string,
  input: { member: string },
  deps: TeamOrgDeps = {},
): Promise<TeamOrgMutationResult> {
  const refused = gate(deps, userId);
  if (refused) return refused;
  try {
    const run = await transactionFor(deps);
    const now = (deps.now ?? (() => new Date()))();
    return await run(async (tx) => {
      const account = await accountState(tx, userId, now);
      if (!account.ok) return account;
      const actor = await actorOf(tx, userId);
      if (!isActor(actor)) return actor;
      if (actor.role === "member") return fail("forbidden");
      if ((await lockOrg(tx, actor.orgId)) === null) return fail("not_in_org");
      const target = await memberInOrg(tx, actor.orgId, input.member);
      if (!target) return fail("member_not_found");
      if (target.role === "owner") return fail("owner_must_transfer");
      if (target.role === "admin" && actor.role !== "owner") return fail("forbidden");
      await detach(tx, actor.orgId, target.user_id);
      return { ok: true, org: await loadOrgView(tx, actor.orgId, actor.role, now) };
    });
  } catch {
    return fail("org_unavailable");
  }
}

/** Change a member's role between admin and member. Owner only. */
export async function setTeamOrgMemberRole(
  userId: string,
  input: { member: string; role: "admin" | "member" },
  deps: TeamOrgDeps = {},
): Promise<TeamOrgMutationResult> {
  const refused = gate(deps, userId);
  if (refused) return refused;
  if (input.role !== "admin" && input.role !== "member") return fail("invalid_role");
  try {
    const run = await transactionFor(deps);
    const now = (deps.now ?? (() => new Date()))();
    return await run(async (tx) => {
      const account = await accountState(tx, userId, now);
      if (!account.ok) return account;
      const actor = await actorOf(tx, userId);
      if (!isActor(actor)) return actor;
      if (actor.role !== "owner") return fail("forbidden");
      if ((await lockOrg(tx, actor.orgId)) === null) return fail("not_in_org");
      const target = await memberInOrg(tx, actor.orgId, input.member);
      if (!target) return fail("member_not_found");
      if (target.role === "owner") return fail("owner_must_transfer");
      await tx`
        update billing_org_members set role = ${input.role}
         where org_id = ${actor.orgId} and user_id = ${target.user_id}
      `;
      return { ok: true, org: await loadOrgView(tx, actor.orgId, actor.role, now) };
    });
  } catch {
    return fail("org_unavailable");
  }
}

/**
 * Set the org's seat count. Owner only. Never below the seats in use or the
 * minimum. Raising seats needs an effective Team plan; lowering stays possible
 * after a downgrade.
 */
export async function setTeamOrgSeats(
  userId: string,
  input: { seats: number },
  deps: TeamOrgDeps = {},
): Promise<TeamOrgMutationResult> {
  const refused = gate(deps, userId);
  if (refused) return refused;
  if (!validSeats(input.seats)) return fail("invalid_seats");
  try {
    const run = await transactionFor(deps);
    const now = (deps.now ?? (() => new Date()))();
    return await run(async (tx) => {
      const account = await accountState(tx, userId, now);
      if (!account.ok) return account;
      const actor = await actorOf(tx, userId);
      if (!isActor(actor)) return actor;
      if (actor.role !== "owner") return fail("forbidden");
      const current = await lockOrg(tx, actor.orgId);
      if (current === null) return fail("not_in_org");
      if (input.seats > current && account.plan !== "team") return fail("team_plan_required");
      if (input.seats < (await assignedCount(tx, actor.orgId))) {
        return fail("seats_below_assigned");
      }
      await tx`
        update billing_orgs set seats = ${input.seats}, updated_at = now() where id = ${actor.orgId}
      `;
      return { ok: true, org: await loadOrgView(tx, actor.orgId, actor.role, now) };
    });
  } catch {
    return fail("org_unavailable");
  }
}

/**
 * Leave the caller's org. A member or admin leaves alone. An owner who is the
 * last person in the org dissolves it: the org row stays (shared billing
 * records are kept) but nobody is linked to it any more.
 */
export async function leaveTeamOrg(
  userId: string,
  deps: TeamOrgDeps = {},
): Promise<TeamOrgMutationResult> {
  const refused = gate(deps, userId);
  if (refused) return refused;
  try {
    const run = await transactionFor(deps);
    const now = (deps.now ?? (() => new Date()))();
    return await run(async (tx) => {
      const account = await accountState(tx, userId, now);
      if (!account.ok) return account;
      const actor = await actorOf(tx, userId);
      if (!isActor(actor)) return actor;
      if ((await lockOrg(tx, actor.orgId)) === null) return fail("not_in_org");
      if (actor.role === "owner" && (await assignedCount(tx, actor.orgId)) > 1) {
        return fail("owner_must_transfer");
      }
      await detach(tx, actor.orgId, userId);
      return { ok: true, org: null };
    });
  } catch {
    return fail("org_unavailable");
  }
}
