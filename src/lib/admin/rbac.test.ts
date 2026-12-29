import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ADMIN_PERMISSIONS,
  AdminPolicy,
  STAFF_ROLES,
  type AdminPermission,
  type StaffRole,
} from "./rbac.ts";

const EXPECTED: Record<StaffRole, AdminPermission[]> = {
  owner: [...ADMIN_PERMISSIONS],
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

describe("AdminPolicy permission matrix", () => {
  for (const role of STAFF_ROLES) {
    it(`${role} has exactly its permissions`, () => {
      for (const permission of ADMIN_PERMISSIONS) {
        assert.equal(
          AdminPolicy.can(role, permission),
          EXPECTED[role].includes(permission),
          `${role} / ${permission}`,
        );
      }
    });
  }

  it("denies anyone without a role", () => {
    for (const permission of ADMIN_PERMISSIONS) {
      assert.equal(AdminPolicy.can(null, permission), false);
      assert.equal(AdminPolicy.can(undefined, permission), false);
    }
  });

  it("analyst never reads users, billing or the audit log", () => {
    assert.equal(AdminPolicy.can("analyst", "admin:read_users"), false);
    assert.equal(AdminPolicy.can("analyst", "admin:read_billing"), false);
    assert.equal(AdminPolicy.can("analyst", "admin:read_audit"), false);
  });

  it("only the owner manages owners and operations", () => {
    for (const role of STAFF_ROLES) {
      assert.equal(AdminPolicy.can(role, "admin:manage_owners"), role === "owner");
      assert.equal(AdminPolicy.can(role, "admin:manage_ops"), role === "owner");
    }
  });
});

describe("AdminPolicy role management", () => {
  const lower: StaffRole[] = ["support", "billing", "analyst"];

  it("owner can grant, change and revoke every role", () => {
    for (const next of STAFF_ROLES) {
      assert.equal(
        AdminPolicy.canManageRole("owner", { current: null, next, targetBootstrapped: false }),
        true,
      );
    }
    for (const current of STAFF_ROLES) {
      assert.equal(
        AdminPolicy.canManageRole("owner", { current, next: null, targetBootstrapped: false }),
        true,
      );
    }
    assert.equal(
      AdminPolicy.canManageRole("owner", {
        current: "admin",
        next: "owner",
        targetBootstrapped: false,
      }),
      true,
    );
  });

  it("admin can manage support, billing and analyst only", () => {
    for (const next of lower) {
      assert.equal(
        AdminPolicy.canManageRole("admin", { current: null, next, targetBootstrapped: false }),
        true,
      );
      for (const current of lower) {
        if (current === next) continue;
        assert.equal(
          AdminPolicy.canManageRole("admin", { current, next, targetBootstrapped: false }),
          true,
        );
      }
      assert.equal(
        AdminPolicy.canManageRole("admin", {
          current: next,
          next: null,
          targetBootstrapped: false,
        }),
        true,
      );
    }
  });

  it("admin cannot promote to owner or admin, or touch owners and admins", () => {
    for (const privileged of ["owner", "admin"] as StaffRole[]) {
      assert.equal(
        AdminPolicy.canManageRole("admin", {
          current: null,
          next: privileged,
          targetBootstrapped: false,
        }),
        false,
      );
      assert.equal(
        AdminPolicy.canManageRole("admin", {
          current: "support",
          next: privileged,
          targetBootstrapped: false,
        }),
        false,
      );
      assert.equal(
        AdminPolicy.canManageRole("admin", {
          current: privileged,
          next: "support",
          targetBootstrapped: false,
        }),
        false,
      );
      assert.equal(
        AdminPolicy.canManageRole("admin", {
          current: privileged,
          next: null,
          targetBootstrapped: false,
        }),
        false,
      );
    }
  });

  it("support, billing and analyst cannot change any role", () => {
    for (const actor of lower) {
      for (const next of [...STAFF_ROLES, null]) {
        for (const current of [...STAFF_ROLES, null]) {
          assert.equal(
            AdminPolicy.canManageRole(actor, { current, next, targetBootstrapped: false }),
            false,
          );
        }
      }
      assert.deepEqual(AdminPolicy.assignableRoles(actor), []);
    }
    assert.equal(
      AdminPolicy.canManageRole(null, {
        current: null,
        next: "support",
        targetBootstrapped: false,
      }),
      false,
    );
  });

  it("nobody changes a bootstrapped owner, and no-op changes are refused", () => {
    for (const actor of STAFF_ROLES) {
      assert.equal(
        AdminPolicy.canManageRole(actor, {
          current: "owner",
          next: "admin",
          targetBootstrapped: true,
        }),
        false,
      );
      assert.equal(
        AdminPolicy.canManageRole(actor, {
          current: "owner",
          next: null,
          targetBootstrapped: true,
        }),
        false,
      );
    }
    assert.equal(
      AdminPolicy.canManageRole("owner", {
        current: "admin",
        next: "admin",
        targetBootstrapped: false,
      }),
      false,
    );
    assert.equal(
      AdminPolicy.canManageRole("owner", { current: null, next: null, targetBootstrapped: false }),
      false,
    );
  });

  it("assignable roles follow the hierarchy", () => {
    assert.deepEqual(AdminPolicy.assignableRoles("owner"), [...STAFF_ROLES]);
    assert.deepEqual(AdminPolicy.assignableRoles("admin"), lower);
  });
});

describe("AdminPolicy owner bootstrap", () => {
  it("parses a comma-separated list, case-insensitively", () => {
    const owners = AdminPolicy.bootstrapOwnerEmails(
      " Owner@Example.Test, second@example.test ,, nope ",
    );
    assert.deepEqual([...owners].sort(), ["owner@example.test", "second@example.test"]);
    assert.equal(AdminPolicy.bootstrapOwnerEmails(undefined).size, 0);
  });

  it("needs a verified email", () => {
    const owners = AdminPolicy.bootstrapOwnerEmails("owner@example.test");
    assert.equal(AdminPolicy.isBootstrapOwner(owners, "OWNER@example.test", true), true);
    assert.equal(AdminPolicy.isBootstrapOwner(owners, "owner@example.test", false), false);
    assert.equal(AdminPolicy.isBootstrapOwner(owners, "other@example.test", true), false);
    assert.equal(AdminPolicy.isBootstrapOwner(owners, null, true), false);
  });

  it("accepts only known roles", () => {
    assert.equal(AdminPolicy.isRole("owner"), true);
    assert.equal(AdminPolicy.isRole("superadmin"), false);
    assert.equal(AdminPolicy.isRole(null), false);
  });
});
