import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql, TransactionRunner } from "@/lib/db";
import { AdminConsole, type AdminActor, type AdminDeps } from "./server.ts";
import type { StaffRole } from "./rbac.ts";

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
let deps: AdminDeps;
let sql: Sql;

const ENV = { APERTURE_ADMIN_OWNER_EMAILS: "Root@Example.test" };

async function user(id: string, email: string, verified = true) {
  await db.query(
    `insert into "user" ("id","name","email","emailVerified") values ($1, $2, $3, $4)`,
    [id, id, email, verified],
  );
}

async function staff(id: string, role: StaffRole) {
  await db.query(`insert into staff_roles (user_id, role) values ($1, $2)`, [id, role]);
}

async function actor(id: string): Promise<AdminActor> {
  const found = await AdminConsole.resolveActor(sql, id, ENV);
  assert.ok(found, `${id} should be staff`);
  return found;
}

async function roleOf(id: string): Promise<string | null> {
  const rows = (
    await db.query<{ role: string }>(`select role from staff_roles where user_id = $1`, [id])
  ).rows;
  return rows[0]?.role ?? null;
}

async function auditCount(): Promise<number> {
  return (await db.query<{ n: number }>(`select count(*)::int as n from admin_audit_log`)).rows[0]!
    .n;
}

before(async () => {
  db = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(await readFile(new URL(file, dir), "utf8"));
  }
  sql = wrapSql(db);
  const transaction: TransactionRunner = (fn) =>
    db.transaction(async (tx) => fn(wrapSql(tx as unknown as PGlite)));
  deps = { sql, transaction, env: ENV };

  await user("root", "root@example.test");
  await user("owner2", "owner2@example.test");
  await staff("owner2", "owner");
  await user("adm", "admin@example.test");
  await staff("adm", "admin");
  await user("sup", "support@example.test");
  await staff("sup", "support");
  await user("bil", "billing@example.test");
  await staff("bil", "billing");
  await user("ana", "analyst@example.test");
  await staff("ana", "analyst");
  await user("plain", "plain@example.test");
  await user("newbie", "newbie@example.test");
  await user("unverified", "unverified@example.test", false);
  await user("unverified-root", "ROOT2@example.test", false);
});

after(async () => {
  await db.close();
});

describe("AdminConsole.emailConfirmed", () => {
  it("is about the visitor's own address, and nothing else", async () => {
    await user("unconfirmed", "unconfirmed@example.test", false);
    assert.equal(await AdminConsole.emailConfirmed(sql, "unconfirmed"), false);
    assert.equal(await AdminConsole.emailConfirmed(sql, "adm"), true);
    assert.equal(await AdminConsole.emailConfirmed(sql, "nobody"), false);
  });
});

describe("staff role resolution", () => {
  it("bootstraps a verified owner from the env list, case-insensitively", async () => {
    const root = await AdminConsole.resolveActor(sql, "root", ENV);
    assert.deepEqual(root, {
      userId: "root",
      email: "root@example.test",
      role: "owner",
      bootstrapped: true,
    });
  });

  it("does not bootstrap an unverified email or when the secret is unset", async () => {
    assert.equal(
      await AdminConsole.resolveActor(sql, "unverified-root", {
        APERTURE_ADMIN_OWNER_EMAILS: "root2@example.test",
      }),
      null,
    );
    assert.equal(await AdminConsole.resolveActor(sql, "root", {}), null);
  });

  it("reads stored roles and refuses non-staff and unverified staff", async () => {
    assert.equal((await AdminConsole.resolveActor(sql, "adm", ENV))?.role, "admin");
    assert.equal((await AdminConsole.resolveActor(sql, "ana", ENV))?.role, "analyst");
    assert.equal(await AdminConsole.resolveActor(sql, "plain", ENV), null);
    await staff("unverified", "admin");
    assert.equal(await AdminConsole.resolveActor(sql, "unverified", ENV), null);
    await db.query(`delete from staff_roles where user_id = 'unverified'`);
  });
});

describe("role changes", () => {
  it("owner grants a role and the audit row is written", async () => {
    const before = await auditCount();
    const result = await AdminConsole.changeRole(
      await actor("root"),
      { email: "newbie@example.test", role: "support" },
      { ipHash: "abc" },
      deps,
    );
    assert.equal(result.ok, true);
    assert.equal(await roleOf("newbie"), "support");
    assert.equal(await auditCount(), before + 1);
    const [row] = (
      await db.query<{
        actor_user_id: string;
        actor_email: string;
        actor_role: string;
        action: string;
        target_id: string;
        before_json: unknown;
        after_json: unknown;
        ip_hash: string;
      }>(`select * from admin_audit_log order by id desc limit 1`)
    ).rows;
    assert.equal(row!.actor_user_id, "root");
    assert.equal(row!.actor_email, "root@example.test");
    assert.equal(row!.actor_role, "owner");
    assert.equal(row!.action, "staff.role.grant");
    assert.equal(row!.target_id, "newbie");
    assert.deepEqual(row!.before_json, { role: null });
    assert.deepEqual(row!.after_json, { role: "support" });
    assert.equal(row!.ip_hash, "abc");
  });

  it("admin changes and revokes lower roles", async () => {
    const adm = await actor("adm");
    assert.equal(
      (
        await AdminConsole.changeRole(
          adm,
          { email: "newbie@example.test", role: "analyst" },
          { ipHash: null },
          deps,
        )
      ).ok,
      true,
    );
    assert.equal(await roleOf("newbie"), "analyst");
    assert.equal(
      (
        await AdminConsole.changeRole(
          adm,
          { email: "newbie@example.test", role: null },
          { ipHash: null },
          deps,
        )
      ).ok,
      true,
    );
    assert.equal(await roleOf("newbie"), null);
    const actions = (
      await db.query<{ action: string }>(
        `select action from admin_audit_log order by id desc limit 2`,
      )
    ).rows.map((r) => r.action);
    assert.deepEqual(actions, ["staff.role.revoke", "staff.role.change"]);
  });

  it("admin cannot grant owner or admin, or change an owner or admin", async () => {
    const adm = await actor("adm");
    const before = await auditCount();
    for (const role of ["owner", "admin"] as StaffRole[]) {
      const result = await AdminConsole.changeRole(
        adm,
        { email: "newbie@example.test", role },
        { ipHash: null },
        deps,
      );
      assert.equal(result.ok, false);
      assert.equal(!result.ok && result.status, 403);
    }
    for (const email of ["owner2@example.test", "admin@example.test"]) {
      const result = await AdminConsole.changeRole(
        adm,
        { email, role: "support" },
        { ipHash: null },
        deps,
      );
      assert.equal(!result.ok && result.status, 403);
    }
    assert.equal(await roleOf("newbie"), null);
    assert.equal(await roleOf("owner2"), "owner");
    assert.equal(await auditCount(), before, "refused changes are not audited as changes");
  });

  it("support, billing and analyst cannot change roles", async () => {
    const before = await auditCount();
    for (const id of ["sup", "bil", "ana"]) {
      const result = await AdminConsole.changeRole(
        await actor(id),
        { email: "newbie@example.test", role: "support" },
        { ipHash: null },
        deps,
      );
      assert.equal(!result.ok && result.status, 403);
    }
    assert.equal(await roleOf("newbie"), null);
    assert.equal(await auditCount(), before);
  });

  it("a bootstrapped owner cannot be demoted or removed", async () => {
    const owner2 = await actor("owner2");
    for (const role of ["admin", null] as Array<StaffRole | null>) {
      const result = await AdminConsole.changeRole(
        owner2,
        { email: "ROOT@example.test", role },
        { ipHash: null },
        deps,
      );
      assert.equal(!result.ok && result.status, 403);
    }
    assert.equal((await AdminConsole.resolveActor(sql, "root", ENV))?.role, "owner");
  });

  it("refuses unverified targets, unknown emails and bad input", async () => {
    const root = await actor("root");
    const unverified = await AdminConsole.changeRole(
      root,
      { email: "unverified@example.test", role: "support" },
      { ipHash: null },
      deps,
    );
    assert.equal(!unverified.ok && unverified.status, 409);
    const missing = await AdminConsole.changeRole(
      root,
      { email: "nobody@example.test", role: "support" },
      { ipHash: null },
      deps,
    );
    assert.equal(!missing.ok && missing.status, 404);
    assert.equal(
      AdminConsole.parseRoleChange({ email: "a@b.test", role: "root" }, false).ok,
      false,
    );
    assert.equal(
      AdminConsole.parseRoleChange({ email: "not-an-email", role: "admin" }, false).ok,
      false,
    );
    assert.equal(AdminConsole.parseRoleChange(["a@b.test"], true).ok, false);
    assert.equal(AdminConsole.parseRoleChange({ email: " A@B.test " }, true).ok, true);
  });

  it("an actor whose role was revoked cannot still change roles", async () => {
    const stale = await actor("adm");
    await db.query(`update staff_roles set role = 'support' where user_id = 'adm'`);
    const result = await AdminConsole.changeRole(
      stale,
      { email: "newbie@example.test", role: "support" },
      { ipHash: null },
      deps,
    );
    assert.equal(!result.ok && result.status, 403);
    await db.query(`update staff_roles set role = 'admin' where user_id = 'adm'`);
  });

  it("the last owner cannot be demoted or removed, even by themselves", async () => {
    // Only stored owner owner2 and bootstrapped root exist. Remove the bootstrap secret.
    const noBootstrap = { ...deps, env: {} };
    const owner2 = (await AdminConsole.resolveActor(sql, "owner2", {}))!;
    assert.equal(owner2.role, "owner");
    for (const role of ["admin", null] as Array<StaffRole | null>) {
      const result = await AdminConsole.changeRole(
        owner2,
        { email: "owner2@example.test", role },
        { ipHash: null },
        noBootstrap,
      );
      assert.equal(!result.ok && result.status, 409);
    }
    assert.equal(await roleOf("owner2"), "owner");
    // With the bootstrapped owner present, owner2 may step down.
    const stepDown = await AdminConsole.changeRole(
      await actor("owner2"),
      { email: "owner2@example.test", role: "admin" },
      { ipHash: null },
      deps,
    );
    assert.equal(stepDown.ok, true);
    await db.query(`update staff_roles set role = 'owner' where user_id = 'owner2'`);
  });
});

describe("audit log and account deletion", () => {
  it("refuses UPDATE, DELETE and TRUNCATE", async () => {
    await assert.rejects(db.query(`update admin_audit_log set action = 'x'`), /append-only/);
    await assert.rejects(db.query(`delete from admin_audit_log`), /append-only/);
    await assert.rejects(db.query(`truncate admin_audit_log`), /append-only/);
  });

  it("deleting an account keeps its audit trail and removes its staff role", async () => {
    const root = await actor("root");
    await AdminConsole.changeRole(
      root,
      { email: "newbie@example.test", role: "billing" },
      { ipHash: null },
      deps,
    );
    await user("temp", "temp@example.test");
    await staff("temp", "support");
    await db.query(
      `insert into staff_roles (user_id, role, granted_by) values ('newbie', 'billing', 'temp') on conflict (user_id) do update set granted_by = 'temp'`,
    );
    const before = await auditCount();
    await db.query(`select aperture_purge_account('root')`);
    await db.query(`select aperture_purge_account('temp')`);
    assert.equal(await auditCount(), before);
    assert.equal(await roleOf("temp"), null);
    const [granted] = (
      await db.query<{ granted_by: string | null }>(
        `select granted_by from staff_roles where user_id = 'newbie'`,
      )
    ).rows;
    assert.equal(granted!.granted_by, null);
    const [kept] = (
      await db.query<{ actor_email: string }>(
        `select actor_email from admin_audit_log where actor_user_id = 'root' limit 1`,
      )
    ).rows;
    assert.equal(kept!.actor_email, "root@example.test");
  });

  it("refuses a staff role for a deleted account", async () => {
    await assert.rejects(
      db.query(`insert into staff_roles (user_id, role) values ('temp', 'support')`),
    );
  });
});

describe("directories", () => {
  it("lists staff including bootstrapped owners, without secrets", async () => {
    const list = await AdminConsole.staff(sql, ENV);
    const root = list.find((m) => m.userId === "root");
    assert.equal(root, undefined, "root was deleted above");
    assert.ok(list.some((m) => m.userId === "owner2" && m.role === "owner"));
    assert.ok(list.some((m) => m.userId === "ana" && m.role === "analyst"));
  });

  it("searches users and returns no secret columns", async () => {
    const users = await AdminConsole.users(sql, "ANALYST");
    assert.equal(users.length, 1);
    assert.equal(users[0]!.email, "analyst@example.test");
    const keys = Object.keys(users[0]!).sort();
    assert.deepEqual(keys, ["createdAt", "email", "emailVerified", "id", "name", "plan", "seat"]);
    assert.equal((await AdminConsole.users(sql, "%")).length, 0, "LIKE wildcards are literal");
  });

  it("overview has aggregate counts only", async () => {
    const overview = await AdminConsole.overview(sql, ENV);
    assert.equal(typeof overview.users, "number");
    assert.equal(overview.latestMigration, null, "no migrator table in this test database");
    assert.equal(JSON.stringify(overview).includes("@"), false);
  });
});

describe("request origin checks", () => {
  const url = "https://aperture.test/api/admin/roles";
  it("lets same-origin reads through and blocks sibling-site scripted reads", () => {
    assert.equal(
      AdminConsole.sameSite(
        new Request(url, { headers: { "sec-fetch-site": "same-origin" } }),
        false,
      ),
      true,
    );
    assert.equal(
      AdminConsole.sameSite(
        new Request(url, { headers: { "sec-fetch-site": "same-site" } }),
        false,
      ),
      false,
    );
    assert.equal(
      AdminConsole.sameSite(
        new Request(url, { headers: { "sec-fetch-site": "cross-site" } }),
        false,
      ),
      false,
    );
  });

  it("mutations need this site's Origin", () => {
    const post = (headers: Record<string, string>) =>
      AdminConsole.sameSite(new Request(url, { method: "POST", headers }), true);
    assert.equal(post({ origin: "https://aperture.test", "sec-fetch-site": "same-origin" }), true);
    assert.equal(post({ "sec-fetch-site": "same-origin" }), false);
    assert.equal(post({ origin: "https://evil.test" }), false);
    assert.equal(post({ origin: "https://sibling.grok.me", "sec-fetch-site": "same-site" }), false);
  });
});

describe("the address in the audit log", () => {
  const key = Buffer.alloc(32, 7);
  const code = (headers: Record<string, string>, of = key) =>
    AdminConsole.ipHash(new Request("https://aperture.test/api/admin/roles", { headers }), of);

  it("is a code that only this server's key leads to", () => {
    const own = code({ "x-forwarded-for": "203.0.113.9" });
    assert.match(own!, /^[0-9a-f]{32}$/);
    assert.equal(code({ "x-forwarded-for": "203.0.113.9:51234" }), own);
    assert.notEqual(code({ "x-forwarded-for": "203.0.113.10" }), own);
    assert.notEqual(code({ "x-forwarded-for": "203.0.113.9" }, Buffer.alloc(32, 8)), own);
  });

  it("is read from the header the site's setting names, as the limits do", () => {
    const before = process.env.APERTURE_ADDRESS_HEADER;
    process.env.APERTURE_ADDRESS_HEADER = "cf-connecting-ip";
    try {
      assert.equal(
        code({ "x-forwarded-for": "198.51.100.1", "cf-connecting-ip": "203.0.113.9" }),
        code({ "x-forwarded-for": "203.0.113.9" }),
      );
    } finally {
      if (before === undefined) delete process.env.APERTURE_ADDRESS_HEADER;
      else process.env.APERTURE_ADDRESS_HEADER = before;
    }
  });

  it("is left empty when no header holds an address", () => {
    assert.equal(code({}), null);
    assert.equal(code({ "x-forwarded-for": "unknown" }), null);
  });
});
