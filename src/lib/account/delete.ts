import { createServerFn } from "@tanstack/react-start";
import { AUTH_COOKIES } from "@/lib/auth/cookies";
import { authMiddleware } from "@/lib/auth/middleware";
import { ANONYMOUS_POOL_ID, isVisitorUserId } from "@/lib/auth/visitor";

export type DeleteAccountResult = { ok: true } | { ok: false; error: string };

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
    // Read while the account has it, to end it on GitHub once the account is gone.
    const { accountToken } = await import("@/lib/github/bot-github.server");
    const { endGithubToken } = await import("@/lib/github/token-store.server");
    const githubToken = await accountToken(userId).catch(() => null);
    // Also read while it is there: a rule on GitHub would go on holding back merges.
    const { hostedDeps, leaveGithub } = await import("@/lib/github/hosted-check.server");
    const tidyGithub = await leaveGithub(await hostedDeps(), userId).catch(() => null);
    // Claim before inspecting billing so a concurrent checkout or plan change
    // cannot start between the provider check and the account purge.
    const { withBillingOperation, BILLING_BUSY } = await import("@/lib/billing/operation-lock");
    const { settleBillingForDeletion } = await import("@/lib/billing/checkout-guard");
    const { openDeletionJournal } = await import("./deletion-journal.server");
    const { journaledAccountDeletion } = await import("./deletion-journal");
    let journal: Awaited<ReturnType<typeof openDeletionJournal>>;
    try {
      // Fail before billing cancellation if the independent journal isn't configured,
      // correctly bound to this primary, or reachable.
      journal = await openDeletionJournal(sql);
    } catch {
      return { ok: false, error: "Account deletion is temporarily unavailable. Contact support." };
    }
    let stage: "billing-claim" | "billing-settlement" | "journaled-purge" = "billing-claim";
    try {
      await withBillingOperation(sql, userId, "delete", async (operation) => {
        stage = "billing-settlement";
        const [billing] = await sql<{
          billing_checkout_txn: string | null;
          billing_subscription_id: string | null;
        }>`
          select billing_checkout_txn,billing_subscription_id from user_settings where user_id=${userId}
        `;
        if (billing?.billing_checkout_txn || billing?.billing_subscription_id) {
          const { polarBillingConfig } = await import("@/lib/billing/polar-config");
          const config = polarBillingConfig(process.env);
          if (!config)
            throw new Error(
              "Billing is not configured. Contact support to resolve your payment before deleting the account.",
            );
          const { cancelPolarSubscription } = await import("@/lib/billing/polar-webhook.server");
          await settleBillingForDeletion(billing, {
            checkout: async () => {
              throw new Error(
                "A checkout is still being processed. Wait for the payment to settle before deleting your account.",
              );
            },
            cancelCheckout: async () => {
              throw new Error(
                "A checkout is still being processed. Wait for the payment to settle before deleting your account.",
              );
            },
            cancelSubscription: async (id) => {
              await cancelPolarSubscription(config, id, userId);
              operation.resolved();
            },
          });
        }
        stage = "journaled-purge";
        await journaledAccountDeletion(sql, journal, userId, operation, async (jobs) => {
          if (!jobs.length) return;
          try {
            const { abortJob } = await import("@/lib/jobs/runner.server");
            for (const job of jobs) abortJob(job);
          } catch {
            console.warn(
              "[account] local job cancellation unavailable after deletion authorization",
            );
          }
        });
      });
    } catch (error) {
      console.warn("[account] deletion stopped:", stage);
      return {
        ok: false,
        error:
          error instanceof Error && error.message === BILLING_BUSY
            ? BILLING_BUSY
            : "Could not confirm payment cancellation or finish account deletion. Access may already be locked; contact support for reconciliation.",
      };
    } finally {
      await journal.close();
    }
    await expireSessionCookies();
    await tidyGithub?.(githubToken).catch(() => undefined);
    if (githubToken) await endGithubToken(githubToken);
    return { ok: true };
  });

/** The session row is already gone, so the cookie has to be expired here. */
async function expireSessionCookies() {
  try {
    const { setCookie } = await import("@tanstack/react-start/server");
    for (const { name } of Object.values(AUTH_COOKIES.cookies)) {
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
