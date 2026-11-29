import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, createAuthMiddleware } from "better-auth/api";
import * as z from "zod";
import { EmailConfirmation, type Query } from "./email-confirmation.ts";
import type { MailMessage, MailTransport } from "./mailer.ts";

export type EmailConfirmationDeps = {
  query: Query;
  /** The mail transport now, or null when this deployment cannot send email. */
  transport: () => MailTransport | null;
};

/** Error codes the login page reads. */
export const EMAIL_CONFIRMATION_CODES = {
  notConfirmed: "EMAIL_NOT_VERIFIED",
  mailUnavailable: "EMAIL_DELIVERY_UNAVAILABLE",
  resendLimited: "CONFIRMATION_RESEND_LIMITED",
  sendFailed: "CONFIRMATION_SEND_FAILED",
} as const;

const MAIL_UNAVAILABLE_MESSAGE =
  "Email sign-up is unavailable right now: this site can't send confirmation emails yet. Continue with Google or X instead.";

type User = { id: string; email: string };

/**
 * Better Auth plugin that makes email/password accounts confirm their address
 * (`EmailConfirmation` holds the rules; this wires them into Better Auth):
 *
 *   - Sign-up with no mail transport is refused with a 503, so production
 *     without a provider fails visibly instead of creating accounts nobody can
 *     confirm. Otherwise sign-up sends the link (`autoSignIn: false` in
 *     `server.ts` means it returns no session).
 *   - Creating a session for an account that still needs confirming throws
 *     `EMAIL_NOT_VERIFIED`. Every sign-in goes through session creation, so
 *     this one hook covers sign-in, sign-up and anything added later.
 *   - `GET /email-confirmation/confirm?token=` spends a link and sends the
 *     browser to `/login?confirmed=1`, or `/login?confirm_error=<reason>`.
 *   - `POST /email-confirmation/resend {email}` sends a fresh link, paced by
 *     `EmailConfirmation.resendDecision` and an IP limit. Its answer is the
 *     same whether or not the address has an account waiting.
 */
export class EmailConfirmationPlugin {
  static create(deps: EmailConfirmationDeps) {
    return {
      id: "email-confirmation",
      init() {
        return {
          options: {
            databaseHooks: {
              session: {
                create: {
                  async before(session: { userId: string }) {
                    if (await EmailConfirmation.needsConfirmation(deps.query, session.userId)) {
                      throw new APIError("FORBIDDEN", {
                        code: EMAIL_CONFIRMATION_CODES.notConfirmed,
                        message: "Confirm your email first. We sent a link to your inbox.",
                      });
                    }
                  },
                },
              },
            },
          },
        };
      },
      hooks: {
        before: [
          {
            matcher: (ctx) => ctx.path === "/sign-up/email",
            handler: createAuthMiddleware(async () => {
              if (!deps.transport()) {
                throw new APIError("SERVICE_UNAVAILABLE", {
                  code: EMAIL_CONFIRMATION_CODES.mailUnavailable,
                  message: MAIL_UNAVAILABLE_MESSAGE,
                });
              }
            }),
          },
        ],
        after: [
          {
            matcher: (ctx) => ctx.path === "/sign-up/email",
            handler: createAuthMiddleware(async (ctx) => {
              const returned = ctx.context.returned as { user?: { email?: string } } | undefined;
              const email =
                returned && !(returned instanceof Error) ? returned.user?.email : undefined;
              if (!email) return;
              const user = await EmailConfirmationPlugin.waitingUser(deps, email);
              if (!user) return;
              if (!(await EmailConfirmation.resendDecision(deps.query, user.id)).ok) return;
              try {
                await EmailConfirmationPlugin.deliver(deps, user, ctx.context.baseURL);
              } catch (error) {
                // The account exists; the check-your-email screen offers a resend.
                console.error("[email-confirmation] sign-up email not sent", error);
              }
            }),
          },
        ],
      },
      endpoints: {
        confirmEmailLink: createAuthEndpoint(
          EmailConfirmation.CONFIRM_PATH,
          { method: "GET", query: z.object({ token: z.string().max(200) }) },
          async (ctx) => {
            const result = await EmailConfirmation.confirm(deps.query, ctx.query.token);
            throw ctx.redirect(
              result.ok ? "/login?confirmed=1" : `/login?confirm_error=${result.reason}`,
            );
          },
        ),
        resendEmailConfirmation: createAuthEndpoint(
          EmailConfirmation.RESEND_PATH,
          { method: "POST", body: z.object({ email: z.string().max(320) }) },
          async (ctx) => {
            if (!deps.transport()) {
              throw new APIError("SERVICE_UNAVAILABLE", {
                code: EMAIL_CONFIRMATION_CODES.mailUnavailable,
                message: MAIL_UNAVAILABLE_MESSAGE,
              });
            }
            const user = await EmailConfirmationPlugin.waitingUser(deps, ctx.body.email);
            if (user) {
              const decision = await EmailConfirmation.resendDecision(deps.query, user.id);
              if (!decision.ok) {
                throw new APIError("TOO_MANY_REQUESTS", {
                  code: EMAIL_CONFIRMATION_CODES.resendLimited,
                  message: `A link was sent recently. Try again in ${EmailConfirmationPlugin.wait(decision.retryAfterSeconds)}.`,
                  retryAfterSeconds: decision.retryAfterSeconds,
                });
              }
              try {
                await EmailConfirmationPlugin.deliver(deps, user, ctx.context.baseURL);
              } catch (error) {
                console.error("[email-confirmation] resend failed", error);
                throw new APIError("BAD_GATEWAY", {
                  code: EMAIL_CONFIRMATION_CODES.sendFailed,
                  message: "We couldn't send the email. Try again in a minute.",
                });
              }
            }
            return ctx.json({ status: true });
          },
        ),
      },
      rateLimit: [
        {
          pathMatcher: (path: string) => path === EmailConfirmation.RESEND_PATH,
          window: 60,
          max: 3,
        },
      ],
      $ERROR_CODES: {},
    } satisfies BetterAuthPlugin;
  }

  /** The account behind this address when it is still waiting to be confirmed. */
  static async waitingUser(deps: EmailConfirmationDeps, email: string): Promise<User | null> {
    const rows = await deps.query(`select "id", "email" from "user" where lower("email") = $1`, [
      email.trim().toLowerCase(),
    ]);
    const row = rows[0];
    if (!row) return null;
    const user = { id: String(row.id), email: String(row.email) };
    return (await EmailConfirmation.needsConfirmation(deps.query, user.id)) ? user : null;
  }

  /** Issue a link and send it. A send that fails takes its link back, so it does not count against resends. */
  static async deliver(
    deps: EmailConfirmationDeps,
    user: User,
    authBaseUrl: string,
  ): Promise<void> {
    const transport = deps.transport();
    if (!transport) throw new Error(MAIL_UNAVAILABLE_MESSAGE);
    const { token } = await EmailConfirmation.issue(deps.query, user);
    try {
      await transport.send(
        EmailConfirmationPlugin.message(
          user.email,
          EmailConfirmation.confirmUrl(authBaseUrl, token),
        ),
      );
    } catch (error) {
      await deps.query(`delete from email_confirmation_tokens where token_hash = $1`, [
        EmailConfirmation.hashToken(token),
      ]);
      throw error;
    }
  }

  static message(to: string, url: string): MailMessage {
    const text = [
      "Confirm your email to finish creating your Aperture account:",
      "",
      url,
      "",
      "The link works once and expires in 24 hours. If you didn't sign up for Aperture, ignore this email.",
    ].join("\n");
    const href = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const html = `<p>Confirm your email to finish creating your Aperture account:</p><p><a href="${href}">Confirm my email</a></p><p>The link works once and expires in 24 hours. If you didn't sign up for Aperture, ignore this email.</p>`;
    return { to, subject: "Confirm your email for Aperture", text, html };
  }

  static wait(seconds: number): string {
    if (seconds < 90) return `${seconds} seconds`;
    const minutes = Math.ceil(seconds / 60);
    if (minutes < 90) return `${minutes} minutes`;
    return `${Math.ceil(minutes / 60)} hours`;
  }
}
