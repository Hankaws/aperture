/**
 * Least-privilege roles for the internal company administration console.
 *
 * Pure: no database, no request, no secrets. The server guard
 * (`./server.ts`) resolves who someone is; this class decides what that role
 * may do. The /admin page imports it too, to draw the permission matrix and
 * hide tabs, but hiding is only a courtesy: every route and API checks again
 * on the server.
 *
 * Separate from customer team seats (`billing_org_members`: owner, admin,
 * member), which are a company's own seats, not Aperture staff.
 */

export const STAFF_ROLES = ["owner", "admin", "support", "billing", "analyst"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const ADMIN_PERMISSIONS = [
  "admin:read_overview",
  "admin:read_users",
  "admin:read_billing",
  "admin:read_audit",
  "admin:manage_roles",
  "admin:manage_owners",
  "admin:manage_ops",
] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export const ROLE_LABELS: Readonly<Record<StaffRole, string>> = {
  owner: "Owner",
  admin: "Admin",
  support: "Support",
  billing: "Billing",
  analyst: "Analyst",
};

export const PERMISSION_LABELS: Readonly<Record<AdminPermission, string>> = {
  "admin:read_overview": "Overview: system health, migrations, aggregate usage",
  "admin:read_users": "Users: read-only user and seat directory",
  "admin:read_billing": "Billing: read-only billing orgs and webhook deliveries",
  "admin:read_audit": "Audit log: read the trail of admin actions",
  "admin:manage_roles": "Roles: assign and revoke Support, Billing and Analyst",
  "admin:manage_owners": "Owners: assign and change Owner and Admin roles",
  "admin:manage_ops": "Operations: change site settings",
};

/** Roles an admin (not an owner) may assign, change or revoke. */
const ADMIN_MANAGED_ROLES: readonly StaffRole[] = ["support", "billing", "analyst"];

export class AdminPolicy {
  private static readonly MATRIX: Readonly<Record<StaffRole, readonly AdminPermission[]>> = {
    owner: ADMIN_PERMISSIONS,
    admin: [
      "admin:read_overview",
      "admin:read_users",
      "admin:read_billing",
      "admin:read_audit",
      "admin:manage_roles",
    ],
    support: ["admin:read_overview", "admin:read_users"],
    billing: ["admin:read_overview", "admin:read_billing"],
    analyst: ["admin:read_overview"],
  };

  static isRole(value: unknown): value is StaffRole {
    return typeof value === "string" && (STAFF_ROLES as readonly string[]).includes(value);
  }

  static permissionsOf(role: StaffRole): readonly AdminPermission[] {
    return AdminPolicy.MATRIX[role];
  }

  static can(role: StaffRole | null | undefined, permission: AdminPermission): boolean {
    return role != null && AdminPolicy.MATRIX[role].includes(permission);
  }

  /**
   * Whether `actor` may give `target` the role `next`, or take `target`'s
   * current role `current` away (`next` null). Deny by default.
   *
   * - Owners may manage every role, including Owner and Admin.
   * - Admins may only assign, change or revoke Support, Billing and Analyst:
   *   never grant Owner or Admin, and never touch someone who is an Owner or
   *   an Admin now.
   * - Everyone else manages nothing.
   * - An owner bootstrapped by `APERTURE_ADMIN_OWNER_EMAILS` is never changed
   *   or removed here; change the secret instead.
   */
  static canManageRole(
    actor: StaffRole | null | undefined,
    change: { current: StaffRole | null; next: StaffRole | null; targetBootstrapped: boolean },
  ): boolean {
    if (!AdminPolicy.can(actor, "admin:manage_roles")) return false;
    if (change.targetBootstrapped) return false;
    if (change.current === null && change.next === null) return false;
    if (change.current === change.next) return false;
    if (actor === "owner") return true;
    if (actor !== "admin") return false;
    if (change.current !== null && !ADMIN_MANAGED_ROLES.includes(change.current)) return false;
    if (change.next !== null && !ADMIN_MANAGED_ROLES.includes(change.next)) return false;
    return true;
  }

  /** Roles `actor` may hand out, for the role picker. */
  static assignableRoles(actor: StaffRole | null | undefined): readonly StaffRole[] {
    if (actor === "owner") return STAFF_ROLES;
    if (actor === "admin") return ADMIN_MANAGED_ROLES;
    return [];
  }

  /**
   * Owner emails from `APERTURE_ADMIN_OWNER_EMAILS`: comma-separated, trimmed,
   * lower-cased. Empty or unset means no bootstrapped owner.
   */
  static bootstrapOwnerEmails(value: string | undefined): ReadonlySet<string> {
    const emails = new Set<string>();
    for (const part of (value ?? "").split(",")) {
      const email = part.trim().toLowerCase();
      if (email && email.includes("@")) emails.add(email);
    }
    return emails;
  }

  static isBootstrapOwner(
    owners: ReadonlySet<string>,
    email: string | null | undefined,
    emailVerified: boolean,
  ): boolean {
    return emailVerified && !!email && owners.has(email.trim().toLowerCase());
  }
}
