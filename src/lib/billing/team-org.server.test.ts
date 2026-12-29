import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql, TransactionRunner } from "@/lib/db";
import {
  addTeamOrgMember,
  createTeamOrg,
  getTeamOrg,
  leaveTeamOrg,
  removeTeamOrgMember,
  setTeamOrgMemberRole,
  setTeamOrgSeats,
  type TeamOrgDeps,
} from "./team-org.server.ts";
import { accountPlan, type SeatRow } from "./seat-plan.ts";
import { entitlementsFor } from "./entitlements.server.ts";
import { consumeSandboxRun, loadSandboxQuota } from "../sandbox/quota.ts";

const HOSTED = { APERTURE_DEPLOYMENT_MODE: "hosted" };

function wrapSql(db: PGlite): Sql {
  const queryFn = async <T>(text: string, params: unknown[]) =>
    (await db.query<T>(text, params)).rows;
  const sql = (async <T = Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T[]> => {
    let text = strings[0];
    for (let i = 0; i < values.length; i += 1) text += "$" + (i + 1) + strings[i + 1];
    return queryFn<T>(text, values);
  }) as unknown as Sql;
  sql.query = <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    queryFn<T>(text, params);
  return sql;
}

let db: PGlite;
let sql: Sql;
let deps: TeamOrgDeps;
let ids = 0;

before(async () => {
  db = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(await readFile(new URL(file, dir), "utf8"));
  }
  sql = wrapSql(db);
  const transaction: TransactionRunner = (fn) =>
    db.transaction(async (tx) => fn(wrapSql(tx as unknown as PGlite)));
  deps = { env: HOSTED, sql, transaction, newId: () => `org_test_${(ids += 1)}` };
});

after(async () => {
  await db.close();
});

async function seed(userId: string, plan: string, email = `${userId}@example.test`) {
  await db.query(
    `insert into "user" ("id","name","email","emailVerified") values ($1, $1, $2, true)`,
    [userId, email],
  );
  await db.query("insert into user_settings(user_id, plan) values ($1, $2)", [userId, plan]);
}

/** A Team subscription for so many seats, paid up for a month. */
async function subscribe(userId: string, seats: number | null, status = "active") {
  await db.query(
    `update user_settings
        set plan = 'team', billing_subscription_id = $1 || '_sub', billing_status = $3,
            billing_period_end = now() + interval '30 days', billing_seats = $2
      where user_id = $1`,
    [userId, seats, status],
  );
}

async function planNow(userId: string) {
  const { rows } = await db.query<SeatRow>("select * from user_settings where user_id = $1", [
    userId,
  ]);
  return accountPlan(sql.query, userId, rows[0]);
}

async function orgOf(userId: string) {
  const rows = (
    await db.query<{ billing_org_id: string | null }>(
      "select billing_org_id from user_settings where user_id = $1",
      [userId],
    )
  ).rows;
  return rows[0]?.billing_org_id ?? null;
}

function codeOf(result: { ok: boolean } & Record<string, unknown>) {
  return result.ok ? "ok" : result.code;
}

describe("team org seats against PGLite", () => {
  it("does nothing outside hosted mode and never touches the database", async () => {
    let touched = false;
    const untouched = {
      query: async () => {
        touched = true;
        return [];
      },
    } as unknown as Sql;
    const result = await getTeamOrg("anyone", { env: {}, sql: untouched });
    assert.equal(codeOf(result), "not_available");
    const created = await createTeamOrg("anyone", {}, { env: {}, sql: untouched });
    assert.equal(codeOf(created), "not_available");
    assert.equal(touched, false);
  });

  it("creates an org for a Team account and makes it the owner", async () => {
    await seed("t_owner", "team");
    const created = await createTeamOrg("t_owner", { name: "  Acme  ", seats: 3 }, deps);
    assert.equal(created.ok, true);
    if (!created.ok || !created.org) return assert.fail("expected org");
    assert.equal(created.org.name, "Acme");
    assert.equal(created.org.seats, 3);
    assert.equal(created.org.assignedSeats, 1);
    assert.equal(created.org.availableSeats, 2);
    assert.equal(created.org.yourRole, "owner");
    assert.equal(created.org.sandboxPool.cap, 600);
    assert.equal(await orgOf("t_owner"), created.org.id);

    const again = await createTeamOrg("t_owner", {}, deps);
    assert.equal(codeOf(again), "already_in_org");
  });

  it("starts a Team org at two seats and shares 200 runs per seat", async () => {
    await seed("n_owner", "team");
    await seed("n_member", "team");
    await seed("n_extra", "team");
    const created = await createTeamOrg("n_owner", {}, deps);
    assert.equal(created.ok, true);
    if (!created.ok || !created.org) return assert.fail("expected org");
    assert.equal(created.org.seats, 2);
    assert.equal(created.org.assignedSeats, 1);
    assert.equal(created.org.sandboxPool.cap, 400);

    const added = await addTeamOrgMember("n_owner", { member: "n_member" }, deps);
    assert.equal(added.ok, true);
    if (added.ok && added.org) {
      assert.equal(added.org.assignedSeats, 2);
      assert.equal(added.org.availableSeats, 0);
      assert.equal(added.org.sandboxPool.cap, 400);
    }
    assert.equal(
      codeOf(await addTeamOrgMember("n_owner", { member: "n_extra" }, deps)),
      "seat_limit_reached",
    );
    assert.equal(await orgOf("n_extra"), null);
  });

  it("refuses to create an org without the Team plan, and refuses visitors", async () => {
    await seed("t_pro", "pro");
    await seed("t_hobby", "hobby");
    assert.equal(codeOf(await createTeamOrg("t_pro", {}, deps)), "team_plan_required");
    assert.equal(codeOf(await createTeamOrg("t_hobby", {}, deps)), "team_plan_required");
    assert.equal(codeOf(await createTeamOrg("visitor:abc", {}, deps)), "auth_required");
    assert.equal(codeOf(await createTeamOrg("dev-user", {}, deps)), "auth_required");
    assert.equal(codeOf(await createTeamOrg("t_pro", { seats: 0 }, deps)), "invalid_seats");
    assert.equal(codeOf(await createTeamOrg("t_pro", { seats: 1 }, deps)), "invalid_seats");
    assert.equal(codeOf(await createTeamOrg("t_pro", { seats: 501 }, deps)), "invalid_seats");
    assert.equal(
      codeOf(await createTeamOrg("t_pro", { name: "x".repeat(81) }, deps)),
      "invalid_name",
    );
  });

  it("treats a lapsed Team subscription as not Team", async () => {
    await seed("t_lapsed", "team");
    await db.query(
      "update user_settings set billing_subscription_id = 'sub_x', billing_status = 'canceled' where user_id = 't_lapsed'",
    );
    assert.equal(codeOf(await createTeamOrg("t_lapsed", {}, deps)), "team_plan_required");
  });

  it("adds members by email up to the seat count, and links their pooled quota", async () => {
    await seed("s_owner", "team");
    await seed("s_m1", "hobby", "Seat.One@example.test");
    await seed("s_m2", "pro");
    await seed("s_m3", "hobby");
    const created = await createTeamOrg("s_owner", { seats: 3 }, deps);
    assert.ok(created.ok && created.org);

    const first = await addTeamOrgMember("s_owner", { member: "seat.one@example.test" }, deps);
    assert.equal(first.ok, true);
    if (first.ok && first.org) {
      assert.equal(first.org.assignedSeats, 2);
      assert.deepEqual(
        first.org.members.map((m) => m.role),
        ["owner", "member"],
      );
    }
    assert.equal(await orgOf("s_m1"), created.ok && created.org ? created.org.id : null);

    // Names for everyone in the team, addresses only for those who manage it.
    const seen = async (viewer: string) => {
      const view = await getTeamOrg(viewer, deps);
      return view.ok && view.org ? view.org.members.map((m) => [m.name, m.email]) : null;
    };
    assert.deepEqual(await seen("s_owner"), [
      ["s_owner", "s_owner@example.test"],
      ["s_m1", "Seat.One@example.test"],
    ]);
    assert.deepEqual(await seen("s_m1"), [
      ["s_owner", ""],
      ["s_m1", ""],
    ]);

    const second = await addTeamOrgMember("s_owner", { member: "s_m2" }, deps);
    assert.equal(second.ok, true);
    const full = await addTeamOrgMember("s_owner", { member: "s_m3" }, deps);
    assert.equal(codeOf(full), "seat_limit_reached");
    assert.equal(await orgOf("s_m3"), null);

    const dup = await addTeamOrgMember("s_owner", { member: "s_m1" }, deps);
    assert.equal(codeOf(dup), "already_in_org");
    const missing = await addTeamOrgMember("s_owner", { member: "nobody@example.test" }, deps);
    assert.equal(codeOf(missing), "member_unavailable");
  });

  it("enforces owner and admin authorization", async () => {
    await seed("a_owner", "team");
    await seed("a_admin", "team");
    await seed("a_member", "team");
    await seed("a_other", "team");
    await seed("a_extra", "team");
    assert.ok((await createTeamOrg("a_owner", { seats: 5 }, deps)).ok);
    assert.ok((await addTeamOrgMember("a_owner", { member: "a_admin", role: "admin" }, deps)).ok);
    assert.ok((await addTeamOrgMember("a_owner", { member: "a_member" }, deps)).ok);
    assert.ok((await addTeamOrgMember("a_owner", { member: "a_other" }, deps)).ok);

    // Members cannot add, remove, or change seats.
    assert.equal(
      codeOf(await addTeamOrgMember("a_member", { member: "a_extra" }, deps)),
      "forbidden",
    );
    assert.equal(
      codeOf(await removeTeamOrgMember("a_member", { member: "a_other" }, deps)),
      "forbidden",
    );
    assert.equal(codeOf(await setTeamOrgSeats("a_member", { seats: 4 }, deps)), "forbidden");

    // Admins cannot grant admin, remove admins, or change seats.
    assert.equal(
      codeOf(await addTeamOrgMember("a_admin", { member: "a_extra", role: "admin" }, deps)),
      "forbidden",
    );
    assert.equal(codeOf(await setTeamOrgSeats("a_admin", { seats: 4 }, deps)), "forbidden");
    assert.equal(
      codeOf(await setTeamOrgMemberRole("a_admin", { member: "a_member", role: "admin" }, deps)),
      "forbidden",
    );

    // Owner promotes, then the owner cannot be removed.
    const promoted = await setTeamOrgMemberRole(
      "a_owner",
      { member: "a_other", role: "admin" },
      deps,
    );
    assert.equal(promoted.ok, true);
    assert.equal(
      codeOf(await removeTeamOrgMember("a_admin", { member: "a_other" }, deps)),
      "forbidden",
    );
    assert.equal(
      codeOf(await removeTeamOrgMember("a_admin", { member: "a_owner" }, deps)),
      "owner_must_transfer",
    );
    assert.equal(codeOf(await leaveTeamOrg("a_owner", deps)), "owner_must_transfer");

    // Admin removes a plain member.
    const removed = await removeTeamOrgMember("a_admin", { member: "a_member" }, deps);
    assert.equal(removed.ok, true);
    assert.equal(await orgOf("a_member"), null);

    // A member can leave.
    assert.equal((await leaveTeamOrg("a_other", deps)).ok, true);
    assert.equal(await orgOf("a_other"), null);
  });

  it("keeps organizations isolated from each other", async () => {
    await seed("x_owner", "team");
    await seed("x_member", "team");
    await seed("y_owner", "team");
    await seed("y_member", "team");
    const x = await createTeamOrg("x_owner", { seats: 3 }, deps);
    const y = await createTeamOrg("y_owner", { seats: 3 }, deps);
    assert.ok(x.ok && x.org && y.ok && y.org);
    assert.ok((await addTeamOrgMember("x_owner", { member: "x_member" }, deps)).ok);
    assert.ok((await addTeamOrgMember("y_owner", { member: "y_member" }, deps)).ok);

    // Another org's member cannot be removed or re-roled from this org.
    assert.equal(
      codeOf(await removeTeamOrgMember("x_owner", { member: "y_member" }, deps)),
      "member_not_found",
    );
    assert.equal(
      codeOf(await setTeamOrgMemberRole("x_owner", { member: "y_owner", role: "member" }, deps)),
      "member_not_found",
    );
    // Someone already in another org cannot be added.
    assert.equal(
      codeOf(await addTeamOrgMember("x_owner", { member: "y_member" }, deps)),
      "member_in_other_org",
    );
    assert.equal(await orgOf("y_member"), y.ok && y.org ? y.org.id : null);

    const view = await getTeamOrg("y_member", deps);
    assert.ok(view.ok && view.org);
    if (view.ok && view.org) {
      assert.equal(view.org.id, y.ok && y.org ? y.org.id : "");
      assert.equal(view.org.yourRole, "member");
      assert.ok(view.org.members.every((m) => m.userId.startsWith("y_")));
    }
  });

  it("enforces seat caps and the minimum when seats change", async () => {
    await seed("c_owner", "team");
    await seed("c_m1", "team");
    await seed("c_m2", "team");
    assert.ok((await createTeamOrg("c_owner", { seats: 3 }, deps)).ok);
    assert.ok((await addTeamOrgMember("c_owner", { member: "c_m1" }, deps)).ok);
    assert.ok((await addTeamOrgMember("c_owner", { member: "c_m2" }, deps)).ok);

    assert.equal(
      codeOf(await setTeamOrgSeats("c_owner", { seats: 2 }, deps)),
      "seats_below_assigned",
    );
    assert.equal(codeOf(await setTeamOrgSeats("c_owner", { seats: 0 }, deps)), "invalid_seats");
    assert.equal(codeOf(await setTeamOrgSeats("c_owner", { seats: 1 }, deps)), "invalid_seats");
    assert.equal(codeOf(await setTeamOrgSeats("c_owner", { seats: 1.5 }, deps)), "invalid_seats");
    const same = await setTeamOrgSeats("c_owner", { seats: 3 }, deps);
    assert.ok(same.ok && same.org && same.org.seats === 3);
    const raised = await setTeamOrgSeats("c_owner", { seats: 4 }, deps);
    assert.ok(raised.ok && raised.org);
    if (raised.ok && raised.org) {
      assert.equal(raised.org.seats, 4);
      assert.equal(raised.org.sandboxPool.cap, 800);
    }
  });

  it("after a downgrade, still allows viewing, removing, and lowering seats, but not adding", async () => {
    await seed("d_owner", "team");
    await seed("d_m1", "team");
    await seed("d_new", "team");
    assert.ok((await createTeamOrg("d_owner", { seats: 4 }, deps)).ok);
    assert.ok((await addTeamOrgMember("d_owner", { member: "d_m1" }, deps)).ok);
    await db.query(
      "update user_settings set billing_subscription_id = 'sub_d', billing_status = 'canceled' where user_id = 'd_owner'",
    );
    const view = await getTeamOrg("d_owner", deps);
    assert.ok(view.ok && view.org);
    assert.equal(
      codeOf(await addTeamOrgMember("d_owner", { member: "d_new" }, deps)),
      "team_plan_required",
    );
    assert.equal(
      codeOf(await setTeamOrgSeats("d_owner", { seats: 5 }, deps)),
      "team_plan_required",
    );
    const lowered = await setTeamOrgSeats("d_owner", { seats: 2 }, deps);
    assert.ok(lowered.ok && lowered.org && lowered.org.seats === 2);
    assert.equal((await removeTeamOrgMember("d_owner", { member: "d_m1" }, deps)).ok, true);
  });

  it("refuses deleted and deleting accounts", async () => {
    await seed("f_owner", "team");
    assert.ok((await createTeamOrg("f_owner", { seats: 3 }, deps)).ok);
    await seed("f_deleted", "team");
    await db.query("select * from aperture_purge_account($1)", ["f_deleted"]);
    assert.equal(codeOf(await getTeamOrg("f_deleted", deps)), "account_unavailable");
    assert.equal(
      codeOf(await addTeamOrgMember("f_owner", { member: "f_deleted" }, deps)),
      "member_unavailable",
    );

    await seed("f_deleting", "team");
    await db.query(
      "update user_settings set billing_operation_id = 'op1', billing_operation_kind = 'delete', billing_operation_started_at = now() where user_id = 'f_deleting'",
    );
    assert.equal(codeOf(await createTeamOrg("f_deleting", {}, deps)), "account_unavailable");
  });

  it("removes a deleted member's seat and keeps the shared org", async () => {
    await seed("p_owner", "team");
    await seed("p_member", "team");
    const created = await createTeamOrg("p_owner", { seats: 2 }, deps);
    assert.ok(created.ok && created.org);
    assert.ok((await addTeamOrgMember("p_owner", { member: "p_member" }, deps)).ok);
    await db.query("select * from aperture_purge_account($1)", ["p_member"]);
    const view = await getTeamOrg("p_owner", deps);
    assert.ok(view.ok && view.org);
    if (view.ok && view.org) {
      assert.equal(view.org.assignedSeats, 1);
      assert.equal(view.org.availableSeats, 1);
    }
    // A late write for the deleted account is refused by the account fence.
    await assert.rejects(
      db.query(
        "insert into billing_org_members(org_id, user_id, role) values ($1, 'p_member', 'member')",
        [created.ok && created.org ? created.org.id : ""],
      ),
    );
  });

  it("fails closed without leaking the underlying error", async () => {
    const broken = {
      query: async () => {
        throw new Error("connection to db-internal-host failed: secret");
      },
    } as unknown as Sql;
    const sqlBroken = (async () => {
      throw new Error("connection to db-internal-host failed: secret");
    }) as unknown as Sql;
    sqlBroken.query = broken.query;
    const result = await getTeamOrg("whoever", { env: HOSTED, sql: sqlBroken });
    assert.equal(codeOf(result), "org_unavailable");
    assert.doesNotMatch(JSON.stringify(result), /db-internal-host|secret/);
  });

  it("a subscription decides how many seats there are", async () => {
    await seed("sub_owner", "hobby");
    await subscribe("sub_owner", 3);
    const before = await getTeamOrg("sub_owner", deps);
    assert.ok(before.ok);
    assert.deepEqual([before.canCreate, before.paidSeats], [true, 3]);

    const created = await createTeamOrg("sub_owner", { seats: 50 }, deps);
    assert.ok(created.ok && created.org);
    assert.deepEqual(
      [created.org.seats, created.org.seatsBySubscription, created.org.active],
      [3, true, true],
    );
    for (const seats of [2, 4, 500]) {
      assert.equal(
        codeOf(await setTeamOrgSeats("sub_owner", { seats }, deps)),
        "seats_by_subscription",
      );
    }
    // One from before the number was kept has what Team is sold with.
    await seed("sub_older", "hobby");
    await subscribe("sub_older", null);
    const older = await createTeamOrg("sub_older", { seats: 50 }, deps);
    assert.ok(older.ok && older.org?.seats === 2);
  });

  it("a seat gives its holder Team, as long as it is paid for", async () => {
    await seed("g_owner", "hobby");
    await seed("g_first", "hobby");
    await seed("g_last", "hobby");
    await seed("g_pro", "pro");
    await subscribe("g_owner", 4);
    assert.ok((await createTeamOrg("g_owner", {}, deps)).ok);
    for (const member of ["g_first", "g_pro", "g_last"]) {
      assert.equal(await planNow(member), member === "g_pro" ? "pro" : "hobby");
      assert.ok((await addTeamOrgMember("g_owner", { member }, deps)).ok);
    }
    // The owner comes first, the others in the order they joined.
    for (const [minute, member] of ["g_first", "g_pro", "g_last", "g_owner"].entries()) {
      await db.query(
        "update billing_org_members set created_at = now() + $2 * interval '1 minute' where user_id = $1",
        [member, minute],
      );
    }
    const plans = async () =>
      Object.fromEntries(
        await Promise.all(
          ["g_owner", "g_first", "g_pro", "g_last"].map(async (id) => [id, await planNow(id)]),
        ),
      );
    const all = { g_owner: "team", g_first: "team", g_pro: "pro", g_last: "team" };
    assert.deepEqual(await plans(), all);

    // The limits of a run and of a job go by it, and the runs come from the team's pool.
    const limits = await entitlementsFor("g_last", HOSTED, new Date(), sql);
    assert.equal(limits.plan, "team");
    assert.equal(limits.capabilities.sandbox_runs?.quota?.cap, 800);

    // Fewer seats are paid for now: the owner keeps theirs, and whoever joined last goes without.
    await db.query("update billing_orgs set seats = 3 where id = $1", [await orgOf("g_owner")]);
    assert.deepEqual(await plans(), { ...all, g_last: "hobby" });
    const view = await getTeamOrg("g_owner", deps);
    assert.ok(view.ok && view.org);
    assert.deepEqual(
      view.org.members.filter((m) => !m.seated).map((m) => m.userId),
      ["g_last"],
    );
    await db.query("update billing_orgs set seats = 4 where id = $1", [await orgOf("g_owner")]);

    await subscribe("g_owner", 4, "canceled");
    assert.deepEqual(await plans(), {
      g_owner: "hobby",
      g_first: "hobby",
      g_pro: "pro",
      g_last: "hobby",
    });
    const ended = await getTeamOrg("g_first", deps);
    assert.ok(ended.ok && ended.org?.active === false);

    await subscribe("g_owner", 4);
    assert.ok((await leaveTeamOrg("g_first", deps)).ok);
    assert.deepEqual(await plans(), { ...all, g_first: "hobby" });
    // The one who paid is gone, and with them the plan.
    await db.query("select * from aperture_purge_account($1)", ["g_owner"]);
    assert.equal(await planNow("g_last"), "hobby");
  });

  it("an admin adds people on the team's plan, not on their own", async () => {
    await seed("h_owner", "hobby");
    await seed("h_admin", "pro");
    await seed("h_new", "hobby");
    await seed("h_late", "hobby");
    await subscribe("h_owner", 4);
    assert.ok((await createTeamOrg("h_owner", {}, deps)).ok);
    assert.ok((await addTeamOrgMember("h_owner", { member: "h_admin", role: "admin" }, deps)).ok);
    assert.ok((await addTeamOrgMember("h_admin", { member: "h_new" }, deps)).ok);
    await subscribe("h_owner", 4, "canceled");
    assert.equal(
      codeOf(await addTeamOrgMember("h_admin", { member: "h_late" }, deps)),
      "team_plan_required",
    );
    // A seat gives no right to a team of one's own.
    await subscribe("h_owner", 4);
    assert.ok((await leaveTeamOrg("h_new", deps)).ok);
    assert.equal(codeOf(await createTeamOrg("h_new", {}, deps)), "team_plan_required");
  });

  it("the runs used this month go with the payer into a team and out of it", async () => {
    const now = new Date();
    const period = now.toISOString().slice(0, 7);
    await seed("r_owner", "hobby");
    await subscribe("r_owner", 2);
    const use = async (times: number) => {
      for (let i = 0; i < times; i += 1) {
        const quota = await loadSandboxQuota(sql.query, "r_owner", "team", period);
        assert.equal(await consumeSandboxRun(sql.query, "r_owner", quota, period), true);
      }
      return loadSandboxQuota(sql.query, "r_owner", "team", period);
    };
    assert.deepEqual([(await use(3)).used, (await use(0)).cap], [3, 400]);
    for (const expected of [5, 7]) {
      const created = await createTeamOrg("r_owner", {}, deps);
      assert.ok(created.ok && created.org);
      assert.equal(created.org.sandboxPool.used, expected - 2);
      const inTeam = await use(2);
      assert.deepEqual([inTeam.used, inTeam.cap, inTeam.orgId], [expected, 400, created.org.id]);
      assert.ok((await leaveTeamOrg("r_owner", deps)).ok);
      assert.deepEqual([(await use(0)).used, (await use(0)).orgId], [expected, null]);
    }
  });

  it("lets a lone owner dissolve the org and create another later", async () => {
    await seed("l_owner", "team");
    assert.ok((await createTeamOrg("l_owner", {}, deps)).ok);
    const left = await leaveTeamOrg("l_owner", deps);
    assert.ok(left.ok && left.org === null);
    assert.equal(await orgOf("l_owner"), null);
    assert.ok((await createTeamOrg("l_owner", {}, deps)).ok);
  });
});
