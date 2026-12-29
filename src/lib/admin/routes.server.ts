/**
 * Handlers behind /api/admin/* (server-only). Each one authorizes on the
 * server before it reads anything, and answers a refusal with `{ error }` only.
 */
import { AdminConsole, adminJson, adminRefusal, type AdminDeps } from "./server.ts";
import type { AdminPermission } from "./rbac.ts";

const MAX_BODY = 4_000;

export class AdminRoutes {
  private static async read(
    request: Request,
    permission: AdminPermission,
    load: (sql: Awaited<ReturnType<typeof AdminConsole.sqlFor>>) => Promise<unknown>,
    deps: AdminDeps = {},
  ): Promise<Response> {
    const access = await AdminConsole.authorize(request, permission, { deps });
    if (!access.ok) return adminRefusal(access);
    try {
      const sql = await AdminConsole.sqlFor(deps);
      return adminJson(await load(sql));
    } catch (error) {
      console.warn("[admin] read failed", error);
      return adminJson({ error: "Administration is unavailable just now." }, 503);
    }
  }

  static overview(request: Request, deps: AdminDeps = {}) {
    return AdminRoutes.read(
      request,
      "admin:read_overview",
      async (sql) => ({ overview: await AdminConsole.overview(sql, deps.env ?? process.env) }),
      deps,
    );
  }

  static staff(request: Request, deps: AdminDeps = {}) {
    return AdminRoutes.read(
      request,
      "admin:manage_roles",
      async (sql) => ({ staff: await AdminConsole.staff(sql, deps.env ?? process.env) }),
      deps,
    );
  }

  static users(request: Request, deps: AdminDeps = {}) {
    const q = new URL(request.url).searchParams.get("q") ?? "";
    return AdminRoutes.read(
      request,
      "admin:read_users",
      async (sql) => ({ users: await AdminConsole.users(sql, q) }),
      deps,
    );
  }

  static billing(request: Request, deps: AdminDeps = {}) {
    return AdminRoutes.read(
      request,
      "admin:read_billing",
      async (sql) => ({ billing: await AdminConsole.billing(sql) }),
      deps,
    );
  }

  static audit(request: Request, deps: AdminDeps = {}) {
    const raw = new URL(request.url).searchParams.get("before");
    const before = raw && /^\d{1,15}$/.test(raw) ? Number(raw) : null;
    return AdminRoutes.read(
      request,
      "admin:read_audit",
      async (sql) => ({ entries: await AdminConsole.audit(sql, before) }),
      deps,
    );
  }

  /** POST assigns or changes a role; DELETE revokes it. Both by user email. */
  static async changeRole(request: Request, deps: AdminDeps = {}): Promise<Response> {
    const access = await AdminConsole.authorize(request, "admin:manage_roles", {
      mutation: true,
      deps,
    });
    if (!access.ok) return adminRefusal(access);
    const revoke = request.method === "DELETE";
    if (!revoke && request.method !== "POST")
      return adminJson({ error: "Method not allowed" }, 405);
    const type = request.headers.get("content-type") ?? "";
    if (!type.toLowerCase().startsWith("application/json"))
      return adminJson({ error: "Send JSON." }, 415);
    const raw = await request.text();
    if (raw.length > MAX_BODY) return adminJson({ error: "Too large" }, 413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return adminJson({ error: "Invalid JSON." }, 400);
    }
    const change = AdminConsole.parseRoleChange(body, revoke);
    if (!change.ok) return adminRefusal(change);
    const result = await AdminConsole.changeRole(
      access.actor,
      { email: change.email, role: change.role },
      { ipHash: AdminConsole.ipHash(request) },
      deps,
    );
    if (!result.ok) return adminRefusal(result);
    return adminJson({ member: result.member });
  }
}
