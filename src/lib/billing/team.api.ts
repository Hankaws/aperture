import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import {
  teamOrgCreateInput,
  teamOrgEventsInput,
  teamOrgHandOverInput,
  teamOrgMemberInput,
  teamOrgNameInput,
  teamOrgRoleInput,
  teamOrgSeatsInput,
} from "@/lib/security/inputs";
import { overLimit } from "@/lib/security/rate-limit";
import type { TeamOrgEventsResult, TeamOrgMutationResult, TeamOrgResult } from "./team-org.server";
import type { BillingUsageResult } from "./usage.server";

const RATE_LIMITED = {
  ok: false as const,
  code: "rate_limited" as const,
  error: "Too many requests. Try again in a moment.",
};

/** The signed-in user's plan, usage, and whether commercial entry points are offered. */
export const getBillingUsage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<BillingUsageResult> => {
    const busy = await overLimit("usage", context.userId);
    if (busy) return { ok: false, code: "usage_unavailable", error: busy };
    const { loadBillingUsage } = await import("./usage.server");
    return loadBillingUsage(context.userId);
  });

/** The signed-in user's own team organization (hosted deployments only). */
export const getTeamOrg = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<TeamOrgResult> => {
    const busy = await overLimit("usage", context.userId);
    if (busy) return { ...RATE_LIMITED };
    const orgs = await import("./team-org.server");
    return orgs.getTeamOrg(context.userId);
  });

export const createTeamOrg = createServerFn({ method: "POST" })
  .validator(teamOrgCreateInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<TeamOrgMutationResult> => {
    const busy = await overLimit("team", context.userId);
    if (busy) return { ...RATE_LIMITED };
    const orgs = await import("./team-org.server");
    return orgs.createTeamOrg(context.userId, { name: data.name, seats: data.seats });
  });

export const addTeamOrgMember = createServerFn({ method: "POST" })
  .validator(teamOrgMemberInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<TeamOrgMutationResult> => {
    const busy = await overLimit("team", context.userId);
    if (busy) return { ...RATE_LIMITED };
    const orgs = await import("./team-org.server");
    return orgs.addTeamOrgMember(context.userId, { member: data.member, role: data.role });
  });

export const removeTeamOrgMember = createServerFn({ method: "POST" })
  .validator(teamOrgMemberInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<TeamOrgMutationResult> => {
    const busy = await overLimit("team", context.userId);
    if (busy) return { ...RATE_LIMITED };
    const orgs = await import("./team-org.server");
    return orgs.removeTeamOrgMember(context.userId, { member: data.member });
  });

export const setTeamOrgMemberRole = createServerFn({ method: "POST" })
  .validator(teamOrgRoleInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<TeamOrgMutationResult> => {
    const busy = await overLimit("team", context.userId);
    if (busy) return { ...RATE_LIMITED };
    const orgs = await import("./team-org.server");
    return orgs.setTeamOrgMemberRole(context.userId, { member: data.member, role: data.role });
  });

export const handOverTeamOrg = createServerFn({ method: "POST" })
  .validator(teamOrgHandOverInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<TeamOrgMutationResult> => {
    const busy = await overLimit("team", context.userId);
    if (busy) return { ...RATE_LIMITED };
    const orgs = await import("./team-org.server");
    return orgs.handOverTeamOrg(context.userId, { member: data.member });
  });

export const setTeamOrgSeats = createServerFn({ method: "POST" })
  .validator(teamOrgSeatsInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<TeamOrgMutationResult> => {
    const busy = await overLimit("team", context.userId);
    if (busy) return { ...RATE_LIMITED };
    const orgs = await import("./team-org.server");
    return orgs.setTeamOrgSeats(context.userId, { seats: data.seats });
  });

export const leaveTeamOrg = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<TeamOrgMutationResult> => {
    const busy = await overLimit("team", context.userId);
    if (busy) return { ...RATE_LIMITED };
    const orgs = await import("./team-org.server");
    return orgs.leaveTeamOrg(context.userId);
  });

export const renameTeamOrg = createServerFn({ method: "POST" })
  .validator(teamOrgNameInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<TeamOrgMutationResult> => {
    const busy = await overLimit("team", context.userId);
    if (busy) return { ...RATE_LIMITED };
    const orgs = await import("./team-org.server");
    return orgs.renameTeamOrg(context.userId, { name: data.name });
  });

/** The log of the signed-in user's own team, a page at a time. */
export const getTeamOrgEvents = createServerFn({ method: "POST" })
  .validator(teamOrgEventsInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<TeamOrgEventsResult> => {
    const busy = await overLimit("usage", context.userId);
    if (busy) return { ...RATE_LIMITED };
    const orgs = await import("./team-org.server");
    return orgs.getTeamOrgEvents(context.userId, { before: data.before });
  });
