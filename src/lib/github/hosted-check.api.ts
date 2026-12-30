import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { hostedCheckId, hostedCheckNowInput, hostedCheckOnInput } from "@/lib/security/inputs";
import { overLimit } from "@/lib/security/rate-limit";
import type { HostedRepo } from "./hosted-check";

/** The hosted check on pull requests, for Settings (`hosted-check.server.ts`). */
export type HostedChecks = {
  /** The plan has it. A copy somebody runs themselves always does. */
  allowed: boolean;
  connected: boolean;
  repos: HostedRepo[];
};
export type HostedAnswer = { ok: true; note?: string } | { ok: false; error: string };

export const listHostedChecks = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<HostedChecks> => {
    const { hostedDeps, listHosted } = await import("./hosted-check.server");
    const { authorizeHostedPrCheck } = await import("@/lib/billing/enforcement.server");
    const deps = await hostedDeps();
    const [may, token, repos] = await Promise.all([
      authorizeHostedPrCheck(context.userId),
      deps.token(context.userId),
      listHosted(deps, context.userId),
    ]);
    // A plan that could not be read just now is not "no plan": turning it on asks again.
    const allowed = may.ok || may.code !== "entitlement_required";
    return { allowed, connected: token !== null, repos };
  });

export const turnOnHostedCheck = createServerFn({ method: "POST" })
  .validator(hostedCheckOnInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<HostedAnswer> => {
    const busy = await overLimit("settings", context.userId);
    if (busy) return { ok: false, error: busy };
    const { hostedDeps, turnOn } = await import("./hosted-check.server");
    return turnOn(await hostedDeps(), context.userId, data);
  });

export const turnOffHostedCheck = createServerFn({ method: "POST" })
  .validator(hostedCheckId)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<HostedAnswer> => {
    const { hostedDeps, turnOff } = await import("./hosted-check.server");
    return turnOff(await hostedDeps(), context.userId, data.id);
  });

export const checkHostedPullNow = createServerFn({ method: "POST" })
  .validator(hostedCheckNowInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<HostedAnswer> => {
    const busy = await overLimit("settings", context.userId);
    if (busy) return { ok: false, error: busy };
    const { checkNow, hostedDeps } = await import("./hosted-check.server");
    const { keepAlive } = await import("@/lib/jobs/keep-alive.server");
    return checkNow(await hostedDeps(), context.userId, data, keepAlive);
  });
