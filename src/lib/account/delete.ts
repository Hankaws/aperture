import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { ANONYMOUS_POOL_ID, isVisitorUserId } from "@/lib/auth/visitor";

export type DeleteAccountResult = { ok: true } | { ok: false; error: string };

const SESSION_COOKIES = [
  "__Host-grok-auth.session_token",
  "__Host-grok-auth.session_data",
  "__Host-grok-auth.account_data",
  "__Host-grok-auth.dont_remember",
];

/** Deletes the account, every saved project and app-owned record, and session cookies. */
export const deleteAccount = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<DeleteAccountResult> => {
    const userId = context.userId;
    if (!userId || userId === ANONYMOUS_POOL_ID || isVisitorUserId(userId)) {
      return { ok: false, error: "This account cannot be deleted." };
    }
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    // A live subscription is cancelled at Paddle first: deleting the account must not
    // leave Paddle charging for it. If that fails, nothing is deleted.
    const billing = await sql<{
      billing_subscription_id: string | null;
      billing_status: string | null;
    }>`
      select billing_subscription_id, billing_status from user_settings where user_id = ${userId}
    `;
    const subscription = billing[0]?.billing_subscription_id;
    if (subscription && billing[0]?.billing_status !== "canceled") {
      const { cancelNow, paddleConfig } = await import("@/lib/billing/paddle.server");
      const config = paddleConfig();
      try {
        if (!config) throw new Error("Billing is not configured.");
        await cancelNow(config, subscription);
      } catch {
        return {
          ok: false,
          error:
            "Could not cancel the subscription. Cancel it in Settings → Plan → Manage billing, then delete the account.",
        };
      }
    }
    let activeJobs: { job_id: string }[];
    try {
      // One database statement: if any part fails, no partial deletion is
      // committed. The identity comes only from authenticated context.
      activeJobs = await sql<{ job_id: string }>`select * from aperture_purge_account(${userId})`;
    } catch {
      return { ok: false, error: "Could not delete the account. Try again." };
    }
    if (activeJobs.length) {
      try {
        const { abortJob } = await import("@/lib/jobs/runner.server");
        for (const { job_id } of activeJobs) abortJob(job_id);
      } catch {
        console.warn("[account] local job cancellation unavailable after deletion");
      }
    }
    await expireSessionCookies();
    return { ok: true };
  });

/** The session row is already gone, so the cookie has to be expired here. */
async function expireSessionCookies() {
  try {
    const { setCookie } = await import("@tanstack/react-start/server");
    for (const name of SESSION_COOKIES) {
      setCookie(name, "", { path: "/", httpOnly: true, secure: true, sameSite: "lax", maxAge: 0 });
    }
    setCookie("__Host-grok_gate_session", "", {
      path: "/",
      httpOnly: false,
      secure: true,
      sameSite: "lax",
      maxAge: 0,
    });
  } catch (err) {
    console.error("[aperture] could not expire the session cookie", err);
  }
}
