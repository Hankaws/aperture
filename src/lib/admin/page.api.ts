import { createServerFn } from "@tanstack/react-start";
import { publicCallerMiddleware } from "@/lib/auth/middleware";
import type { AdminPermission, StaffRole } from "./rbac";

export type AdminPageState =
  | { state: "signed-out" }
  | { state: "denied"; unconfirmed: boolean }
  | { state: "unavailable" }
  | {
      state: "staff";
      role: StaffRole;
      email: string;
      bootstrapped: boolean;
      permissions: readonly AdminPermission[];
    };

/**
 * Who is opening /admin, decided on the server. Signed-out visitors get
 * "signed-out", signed-in people without a staff role get "denied", and
 * neither answer carries any staff, user or audit data. "denied" also says
 * whether the visitor's own email was never confirmed.
 */
export const readAdminPage = createServerFn({ method: "GET" }) // Same-site only, and the caller is resolved again below; signed-out visitors are allowed through
  // so the page can send them to sign in.
  .middleware([publicCallerMiddleware])
  .handler(async (): Promise<AdminPageState> => {
    const { getRequest } = await import("@tanstack/react-start/server");
    const { AdminConsole } = await import("./server");
    const request = getRequest();
    if (!request) return { state: "unavailable" };
    return AdminConsole.pageState(request);
  });

/** The Settings link needs only the authorized visitor's own id, not their staff details. */
export const readAdminAccess = createServerFn({ method: "GET" })
  .middleware([publicCallerMiddleware])
  .handler(async (): Promise<string | null> => {
    const { getRequest, setResponseHeader } = await import("@tanstack/react-start/server");
    const { AdminConsole } = await import("./server");
    setResponseHeader("Cache-Control", "no-store");
    const request = getRequest();
    if (!request) return null;
    const access = await AdminConsole.authorize(request, null);
    return access.ok ? access.actor.userId : null;
  });
