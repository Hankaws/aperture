/**
 * Phase 7.5: Team billing org seat management (server-side).
 *
 * A Team billing org (`billing_orgs`, migration 0022) pools sandbox runs:
 * 200 per seat, shared by everyone whose `user_settings.billing_org_id`
 * points at it. This module administers who holds those seats
 * (`billing_org_members`, migration 0057): creating an org, viewing it,
 * renaming it, adding and removing members, changing roles, changing the seat
 * count, handing it over, leaving, and reading the log of all this.
 *
 * Rules:
 * - Team org billing is a hosted commercial capability. Unless the deployment
 *   sets `APERTURE_DEPLOYMENT_MODE=hosted`, every call answers
 *   `not_available` without touching the database, so self-hosted /
 *   open-source mode is unchanged.
 * - Only the signed-in caller's own org is ever read or changed. No call takes
 *   an org id, so one org cannot reach another.
 * - What each role may do is in team-roles.ts. The role that counts is the one
 *   the caller has once the org's row is locked, so a right that was just taken
 *   away is gone for a request that waited.
 * - Every change adds a line to `billing_org_events` (migration 0060) in its own
 *   transaction: no line without the change, no change without its line. A
 *   change to what is already so writes nothing.
 * - Seats: with a subscription, as many as it pays for (`billing_seats`, set by Polar's notices):
 *   nothing here changes them. A Team plan that the deployment's owner set by hand picks its own
 *   number, at least `TEAM_ORG_MIN_SEATS` (2 at launch), at most `TEAM_ORG_MAX_SEATS`, never fewer
 *   than the seats already assigned. Never more members than seats when somebody is added.
 * - A seat gives its holder the Team plan while the owner's plan is live (`accountPlan`).
 * - The owner's plan pays, so a team is only handed over to somebody whose own Team plan is live.
 *   From then on their seats count. The former owner stays as an admin.
 * - Anonymous visitors, deleted accounts, and accounts being deleted are
 *   refused. Creating an org and adding members need the owner's Team plan to
 *   be live; viewing, removing, leaving, and lowering seats stay possible after a
 *   downgrade so a lapsed team can still tidy up.
 * - Any lookup or write failure fails closed as `org_unavailable`, and no
 *   refusal includes database or billing internals.
 */
import { ANONYMOUS_POOL_ID, isVisitorUserId } from "../auth/visitor.ts";
import type { Sql, TransactionRunner } from "../db.ts";
import { deploymentMode } from "./entitlements.ts";
import type { PlanId } from "./plans.ts";
import { effectivePlan, type BillingRow } from "./subscription.ts";
import {
  isGivenRole,
  isTeamRole,
  mayDo,
  mayManage,
  type GivenRole,
  type TeamAction,
  type TeamEvent,
  type TeamOrgRole,
} from "./team-roles.ts";

/** Smallest seat count an org may have. Two seats at launch; the cap stays 500. */
export const TEAM_ORG_MIN_SEATS = 2;
/** Largest seat count this deployment stores for one org. */
export const TEAM_ORG_MAX_SEATS = 500;
const MAX_ORG_NAME = 80;
const SAFE_ID_PATTERN = /^[a-zA-Z0-9_:@.-]{1,200}$/;

/** Lines of the log at a time. */
const EVENTS_PAGE = 50;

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
  | "seats_by_subscription"
  | "invalid_seats"
  | "invalid_name"
  | "invalid_role"
  | "owner_must_transfer"
  | "new_owner_needs_plan"
  | "rate_limited"
  | "org_unavailable";

export type TeamOrgFailure = { ok: false; code: TeamOrgErrorCode; error: string };

export type TeamOrgMember = {
  userId: string;
  name: string;
  /** Only for the owner, the admins and the viewers. Empty for a member. */
  email: string;
  role: TeamOrgRole;
  joinedAt: string | null;
  /** Within the seats that are paid for. False for the last to join when there are fewer seats now. */
  seated: boolean;
};

export type TeamOrgView = {
  id: string;
  name: string | null;
  seats: number;
  assignedSeats: number;
  availableSeats: number;
  minSeats: number;
  /** The owner's Team plan is live, so the seats give something. */
  active: boolean;
  /** The seats come with the owner's subscription: only Polar's page changes them. */
  seatsBySubscription: boolean;
  /** Pooled sandbox runs: 200 per seat for a Team org. */
  sandboxPool: { used: number; cap: number; period: string };
  yourRole: TeamOrgRole;
  members: TeamOrgMember[];
};

export type TeamOrgResult =
  | {
      ok: true;
      org: TeamOrgView | null;
      canCreate: boolean;
      /** What a new team gets when a subscription says so; null when its owner picks the number. */
      paidSeats: number | null;
    }
  | TeamOrgFailure;
export type TeamOrgMutationResult = { ok: true; org: TeamOrgView | null } | TeamOrgFailure;
export type TeamOrgEventsResult =
  | { ok: true; events: TeamEvent[]; /** Where the next page starts. */ next: number | null }
  | TeamOrgFailure;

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
  forbidden: "Your role in this team does not allow that.",
  member_not_found: "No member of this team matches that.",
  member_unavailable: "That account can't be added to this team.",
  member_in_other_org: "That account already belongs to a team organization.",
  seat_limit_reached: "Every seat in this team is taken. Add seats before adding members.",
  seats_below_assigned: "Remove members before lowering the seat count below the seats in use.",
  seats_by_subscription: "Seats come with your subscription. Change them in Manage billing.",
  invalid_seats: `Seats must be a whole number from ${TEAM_ORG_MIN_SEATS} to ${TEAM_ORG_MAX_SEATS}.`,
  invalid_name: `The team name must be 1 to ${MAX_ORG_NAME} characters.`,
  invalid_role: "A role is admin, viewer or member.",
  owner_must_transfer:
    "The team owner can't be removed or leave while others are in the team. Hand the team over first.",
  new_owner_needs_plan:
    "The new owner needs a Team plan of their own first, because the owner's plan pays for the seats.",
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

type AccountState = {
  ok: true;
  /** What the account pays for itself. A seat in somebody's team gives no right to one of its own. */
  plan: PlanId;
  /** Seats of its live Team subscription; null when none decides them. */
  paidSeats: number | null;
};

/** Deletion fence, deleting claim, and effective plan for one account. */
async function accountState(
  sql: Sql,
  userId: string,
  now: Date,
): Promise<AccountState | TeamOrgFailure> {
  const [fence] = await sql<{ deleted: boolean }>`
    select aperture_account_deleted(${userId}) as deleted
  `;
  if (fence?.deleted) return fail("account_unavailable");
  const rows = await sql<
    BillingRow & { billing_operation_kind: string | null; billing_seats: unknown }
  >`
    select plan, billing_subscription_id, billing_status, billing_period_end,
           billing_cancel_at, billing_past_due_since, billing_operation_kind, billing_seats
      from user_settings
     where user_id = ${userId}
  `;
  const row = rows[0];
  if (row?.billing_operation_kind === "delete") return fail("account_unavailable");
  const plan = effectivePlan(row ?? null, now.getTime());
  const paidSeats =
    plan === "team" && row?.billing_subscription_id
      ? Math.max(1, asInt(row.billing_seats ?? TEAM_ORG_MIN_SEATS, TEAM_ORG_MIN_SEATS))
      : null;
  return { ok: true, plan, paidSeats };
}

/** The account that pays for this team, or null when it is gone. */
async function ownerState(
  sql: Sql,
  orgId: string,
  now: Date,
): Promise<Pick<AccountState, "plan" | "paidSeats"> | null> {
  const owners = await sql<{ user_id: string }>`
    select user_id from billing_org_members where org_id = ${orgId} and role = 'owner'
  `;
  const state = owners[0] ? await accountState(sql, owners[0].user_id, now) : null;
  return state?.ok ? state : null;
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
    place: unknown;
  }>`
    select m.user_id, m.role, m.created_at, u."name" as name, u."email" as email,
           -- Whose seat counts when there are too few, as accountPlan has it.
           row_number() over (order by m.role <> 'owner', m.created_at, m.user_id) as place
      from billing_org_members m
      join "user" u on u."id" = m.user_id
     where m.org_id = ${orgId}
     order by case m.role when 'owner' then 0 when 'admin' then 1 when 'viewer' then 2 else 3 end, m.created_at, m.user_id
  `;
  const owner = await ownerState(sql, orgId, now);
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
    active: owner?.plan === "team",
    seatsBySubscription: owner?.paidSeats != null,
    sandboxPool: { used, cap: sandboxAllowance(planById("team"), seats), period },
    yourRole,
    members: members.map((m) => ({
      userId: m.user_id,
      name: m.name ?? "",
      email: mayDo(yourRole, "see_people") ? (m.email ?? "") : "",
      role: isTeamRole(m.role) ? m.role : "member",
      joinedAt: isoOf(m.created_at),
      seated: asInt(m.place, 1) <= seats,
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
    if (!membership || !isTeamRole(membership.role)) {
      const { paidSeats } = account;
      return { ok: true, org: null, canCreate: account.plan === "team", paidSeats };
    }
    const org = await loadOrgView(sql, membership.org_id, membership.role, now);
    return { ok: true, org, canCreate: false, paidSeats: null };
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

/**
 * Create a team org owned by the signed-in Team account. A subscription says how many seats it
 * has, whatever was asked for. The runs used this month come along.
 */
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
      // One at a time for this account, and not while a notice changes its seats.
      await tx`select user_id from user_settings where user_id = ${userId} for update`;
      const account = await accountState(tx, userId, now);
      if (!account.ok) return account;
      if (account.plan !== "team") return fail("team_plan_required");
      if (await membershipOf(tx, userId)) return fail("already_in_org");
      const linked = await tx<{ billing_org_id: string | null }>`
        select billing_org_id from user_settings where user_id = ${userId}
      `;
      if (linked[0]?.billing_org_id) return fail("already_in_org");
      const exists = await tx<{ id: string }>`select "id" as id from "user" where "id" = ${userId}`;
      if (!exists[0]) return fail("account_unavailable");
      await tx`
        insert into billing_orgs (id, seats, name, sandbox_runs_used, sandbox_run_period)
        select ${orgId}, ${account.paidSeats ?? seats}::integer, ${name.name},
               sandbox_runs_used, sandbox_run_period
          from user_settings where user_id = ${userId}
      `;
      await tx`
        insert into billing_org_members (org_id, user_id, role) values (${orgId}, ${userId}, 'owner')
      `;
      await tx`
        insert into user_settings (user_id, billing_org_id) values (${userId}, ${orgId})
        on conflict (user_id) do update set billing_org_id = ${orgId}, updated_at = now()
      `;
      await note(tx, orgId, "created", userId, { after: String(account.paidSeats ?? seats) });
      const org = await loadOrgView(tx, orgId, "owner", now);
      return { ok: true, org };
    });
  } catch {
    return fail("org_unavailable");
  }
}

type Actor = { orgId: string; role: TeamOrgRole; seats: number };

/**
 * Lock the caller's own org, so that seat checks and member changes do not race, and say what the
 * caller is in it now. Read again after the wait: whoever held the lock may have changed it.
 */
async function lockedActor(sql: Sql, userId: string): Promise<Actor | TeamOrgFailure> {
  const first = await membershipOf(sql, userId);
  if (!first) return fail("not_in_org");
  const [org] = await sql<{ seats: unknown }>`
    select seats from billing_orgs where id = ${first.org_id} for update
  `;
  const now = await membershipOf(sql, userId);
  if (!org || now?.org_id !== first.org_id || !isTeamRole(now.role)) return fail("not_in_org");
  return { orgId: now.org_id, role: now.role, seats: Math.max(1, asInt(org.seats, 1)) };
}

function isActor(value: Actor | TeamOrgFailure): value is Actor {
  return "orgId" in value;
}

/** One line of the log, in the transaction of the change it tells of. */
async function note(
  tx: Sql,
  orgId: string,
  action: TeamAction,
  actorId: string,
  what: { subjectId?: string; before?: string | null; after?: string | null } = {},
): Promise<void> {
  const subjectId = what.subjectId ?? null;
  await tx`
    insert into billing_org_events
      (org_id, action, actor_id, actor_email, subject_id, subject_email, before_value, after_value)
    values (
      ${orgId}, ${action},
      ${actorId}, (select "email" from "user" where "id" = ${actorId}),
      ${subjectId}, (select "email" from "user" where "id" = ${subjectId}),
      ${what.before ?? null}, ${what.after ?? null}
    )
  `;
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
  return row && isTeamRole(row.role) ? { user_id: row.user_id, role: row.role } : null;
}

/** Add an existing account (by id or email). Admins add members, only the owner the other roles. */
export async function addTeamOrgMember(
  userId: string,
  input: { member: string; role?: GivenRole },
  deps: TeamOrgDeps = {},
): Promise<TeamOrgMutationResult> {
  const refused = gate(deps, userId);
  if (refused) return refused;
  const role = input.role ?? "member";
  if (!isGivenRole(role)) return fail("invalid_role");
  try {
    const run = await transactionFor(deps);
    const now = (deps.now ?? (() => new Date()))();
    return await run(async (tx) => {
      const account = await accountState(tx, userId, now);
      if (!account.ok) return account;
      const actor = await lockedActor(tx, userId);
      if (!isActor(actor)) return actor;
      if (!mayManage(actor.role, role)) return fail("forbidden");
      if ((await ownerState(tx, actor.orgId, now))?.plan !== "team") {
        return fail("team_plan_required");
      }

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
      if ((await assignedCount(tx, actor.orgId)) >= actor.seats) return fail("seat_limit_reached");

      await tx`
        insert into billing_org_members (org_id, user_id, role) values (${actor.orgId}, ${target}, ${role})
      `;
      await tx`
        insert into user_settings (user_id, billing_org_id) values (${target}, ${actor.orgId})
        on conflict (user_id) do update set billing_org_id = ${actor.orgId}, updated_at = now()
      `;
      await note(tx, actor.orgId, "added", userId, { subjectId: target, after: role });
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
      const actor = await lockedActor(tx, userId);
      if (!isActor(actor)) return actor;
      // Before the search: who is in the team is not for a member to find out this way.
      if (!mayManage(actor.role, "member")) return fail("forbidden");
      const target = await memberInOrg(tx, actor.orgId, input.member);
      if (!target) return fail("member_not_found");
      if (target.role === "owner") return fail("owner_must_transfer");
      if (!mayManage(actor.role, target.role)) return fail("forbidden");
      await detach(tx, actor.orgId, target.user_id);
      await note(tx, actor.orgId, "removed", userId, {
        subjectId: target.user_id,
        before: target.role,
      });
      return { ok: true, org: await loadOrgView(tx, actor.orgId, actor.role, now) };
    });
  } catch {
    return fail("org_unavailable");
  }
}

/** Change what a member is in the team. Owner only. */
export async function setTeamOrgMemberRole(
  userId: string,
  input: { member: string; role: GivenRole },
  deps: TeamOrgDeps = {},
): Promise<TeamOrgMutationResult> {
  const refused = gate(deps, userId);
  if (refused) return refused;
  if (!isGivenRole(input.role)) return fail("invalid_role");
  try {
    const run = await transactionFor(deps);
    const now = (deps.now ?? (() => new Date()))();
    return await run(async (tx) => {
      const account = await accountState(tx, userId, now);
      if (!account.ok) return account;
      const actor = await lockedActor(tx, userId);
      if (!isActor(actor)) return actor;
      if (!mayDo(actor.role, "roles")) return fail("forbidden");
      const target = await memberInOrg(tx, actor.orgId, input.member);
      if (!target) return fail("member_not_found");
      if (target.role === "owner") return fail("owner_must_transfer");
      if (target.role !== input.role) {
        await tx`
          update billing_org_members set role = ${input.role}
           where org_id = ${actor.orgId} and user_id = ${target.user_id}
        `;
        await note(tx, actor.orgId, "role", userId, {
          subjectId: target.user_id,
          before: target.role,
          after: input.role,
        });
      }
      return { ok: true, org: await loadOrgView(tx, actor.orgId, actor.role, now) };
    });
  } catch {
    return fail("org_unavailable");
  }
}

/**
 * Make another member the owner. Theirs is the plan that pays from then on, so it has to be live,
 * and the team has the seats of their subscription. The former owner becomes an admin; what they
 * pay for themselves goes on until they cancel it.
 */
export async function handOverTeamOrg(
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
      const mine = await membershipOf(tx, userId);
      if (!mine) return fail("not_in_org");
      if (!isTeamRole(mine.role) || !mayDo(mine.role, "hand_over")) return fail("forbidden");
      const wanted = await memberInOrg(tx, mine.org_id, input.member);
      if (!wanted) return fail("member_not_found");
      // Accounts before the team, as a notice from Polar locks them: neither changes underneath.
      await tx`
        select user_id from user_settings where user_id in (${userId}, ${wanted.user_id})
         order by user_id for update
      `;
      const account = await accountState(tx, userId, now);
      if (!account.ok) return account;
      const actor = await lockedActor(tx, userId);
      if (!isActor(actor)) return actor;
      if (!mayDo(actor.role, "hand_over")) return fail("forbidden");
      const target = await memberInOrg(tx, actor.orgId, wanted.user_id);
      if (!target) return fail("member_not_found");
      if (target.role !== "owner") {
        const next = await accountState(tx, target.user_id, now);
        if (!next.ok) return fail("member_unavailable");
        if (next.plan !== "team") return fail("new_owner_needs_plan");
        await tx`
          update billing_org_members
             set role = case when user_id = ${target.user_id} then 'owner' else 'admin' end
           where org_id = ${actor.orgId} and user_id in (${userId}, ${target.user_id})
        `;
        await note(tx, actor.orgId, "role", userId, {
          subjectId: target.user_id,
          before: target.role,
          after: "owner",
        });
        if (next.paidSeats !== null && next.paidSeats !== actor.seats) {
          await tx`
            update billing_orgs set seats = ${next.paidSeats}, updated_at = now()
             where id = ${actor.orgId}
          `;
          await tx`
            insert into billing_org_events (org_id, action, before_value, after_value)
            values (${actor.orgId}, 'seats_paid', ${String(actor.seats)}, ${String(next.paidSeats)})
          `;
        }
      }
      const role = target.role === "owner" ? "owner" : "admin";
      return { ok: true, org: await loadOrgView(tx, actor.orgId, role, now) };
    });
  } catch {
    return fail("org_unavailable");
  }
}

/**
 * Set the org's seat count. Owner only, and only without a subscription that
 * says how many are paid for. Never below the seats in use or the minimum.
 * Raising seats needs an effective Team plan; lowering stays possible after a
 * downgrade.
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
      const actor = await lockedActor(tx, userId);
      if (!isActor(actor)) return actor;
      if (!mayDo(actor.role, "seats")) return fail("forbidden");
      if (account.paidSeats !== null) return fail("seats_by_subscription");
      if (input.seats > actor.seats && account.plan !== "team") return fail("team_plan_required");
      if (input.seats < (await assignedCount(tx, actor.orgId))) {
        return fail("seats_below_assigned");
      }
      if (input.seats !== actor.seats) {
        await tx`
          update billing_orgs set seats = ${input.seats}, updated_at = now() where id = ${actor.orgId}
        `;
        await note(tx, actor.orgId, "seats", userId, {
          before: String(actor.seats),
          after: String(input.seats),
        });
      }
      return { ok: true, org: await loadOrgView(tx, actor.orgId, actor.role, now) };
    });
  } catch {
    return fail("org_unavailable");
  }
}

/**
 * Leave the caller's org. A member or admin leaves alone. An owner who is the
 * last person in the org dissolves it: the org row stays (shared billing
 * records are kept) but nobody is linked to it any more, and its log goes. The
 * runs used this month go back to the owner's own count.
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
      const actor = await lockedActor(tx, userId);
      if (!isActor(actor)) return actor;
      if (actor.role === "owner" && (await assignedCount(tx, actor.orgId)) > 1) {
        return fail("owner_must_transfer");
      }
      if (actor.role === "owner") {
        await tx`
          update user_settings us
             set sandbox_runs_used = o.sandbox_runs_used, sandbox_run_period = o.sandbox_run_period
            from billing_orgs o
           where o.id = ${actor.orgId} and us.user_id = ${userId}
        `;
      }
      await detach(tx, actor.orgId, userId);
      if (actor.role === "owner") {
        await tx`delete from billing_org_events where org_id = ${actor.orgId}`;
      } else {
        await note(tx, actor.orgId, "left", userId, { before: actor.role });
      }
      return { ok: true, org: null };
    });
  } catch {
    return fail("org_unavailable");
  }
}

/** Give the team another name. Owner or admin. */
export async function renameTeamOrg(
  userId: string,
  input: { name: string },
  deps: TeamOrgDeps = {},
): Promise<TeamOrgMutationResult> {
  const refused = gate(deps, userId);
  if (refused) return refused;
  const cleaned = cleanName(input.name);
  if (!cleaned.ok) return cleaned;
  const { name } = cleaned;
  if (name === null) return fail("invalid_name");
  try {
    const run = await transactionFor(deps);
    const now = (deps.now ?? (() => new Date()))();
    return await run(async (tx) => {
      const account = await accountState(tx, userId, now);
      if (!account.ok) return account;
      const actor = await lockedActor(tx, userId);
      if (!isActor(actor)) return actor;
      if (!mayDo(actor.role, "rename")) return fail("forbidden");
      const [org] = await tx<{ name: string | null }>`
        select name from billing_orgs where id = ${actor.orgId}
      `;
      if (org?.name !== name) {
        await tx`
          update billing_orgs set name = ${name}, updated_at = now() where id = ${actor.orgId}
        `;
        await note(tx, actor.orgId, "renamed", userId, { before: org?.name, after: name });
      }
      return { ok: true, org: await loadOrgView(tx, actor.orgId, actor.role, now) };
    });
  } catch {
    return fail("org_unavailable");
  }
}

/** The log of the caller's own org, newest first. Owner, admin or viewer. */
export async function getTeamOrgEvents(
  userId: string,
  input: { before?: number } = {},
  deps: TeamOrgDeps = {},
): Promise<TeamOrgEventsResult> {
  const refused = gate(deps, userId);
  if (refused) return refused;
  try {
    const sql = await sqlFor(deps);
    const account = await accountState(sql, userId, (deps.now ?? (() => new Date()))());
    if (!account.ok) return account;
    const membership = await membershipOf(sql, userId);
    if (!membership || !isTeamRole(membership.role)) return fail("not_in_org");
    if (!mayDo(membership.role, "see_log")) return fail("forbidden");
    const rows = await sql<{
      id: unknown;
      action: TeamAction;
      actor_email: string | null;
      subject_email: string | null;
      before_value: string | null;
      after_value: string | null;
      created_at: unknown;
    }>`
      select id, action, actor_email, subject_email, before_value, after_value, created_at
        from billing_org_events
       where org_id = ${membership.org_id} and id < ${input.before ?? Number.MAX_SAFE_INTEGER}::bigint
       order by id desc
       limit ${EVENTS_PAGE + 1}
    `;
    const events = rows.slice(0, EVENTS_PAGE).map((row) => ({
      id: asInt(row.id, 0),
      action: row.action,
      actor: row.actor_email,
      subject: row.subject_email,
      before: row.before_value,
      after: row.after_value,
      at: isoOf(row.created_at),
    }));
    return { ok: true, events, next: rows.length > EVENTS_PAGE ? events.at(-1)!.id : null };
  } catch {
    return fail("org_unavailable");
  }
}
