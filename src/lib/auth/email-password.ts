/**
 * Local email/password accounts (this app's Better Auth DB — not the broker).
 *
 * New accounts are made only with Google or X. Email/password sign-up is
 * closed on the server, so a direct call to `/api/auth/sign-up/email` is
 * refused whatever the page shows; accounts that already have a password keep
 * signing in with it, so nobody is locked out.
 */
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";

/** A password account the launch smoke signs in with. */
export type TestPasswordAccount = { email: string; password: string; name: string };

type Env = Record<string, string | undefined>;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export class EmailPassword {
  static readonly SIGN_UP_PATH = "/sign-up/email";
  static readonly SIGN_IN_PATH = "/sign-in/email";
  static readonly SIGN_UP_CLOSED_CODE = "EMAIL_SIGN_UP_CLOSED";
  static readonly SIGN_UP_CLOSED =
    "New accounts are made with Google or X. If you already have an Aperture password, sign in with it.";
  /** Env var listing password accounts to create for the launch smoke; see `testAccounts`. */
  static readonly TEST_ACCOUNTS_ENV = "APERTURE_TEST_PASSWORD_ACCOUNTS";

  /** Better Auth's `emailAndPassword` options: sign-in on, sign-up off. */
  static options() {
    return { enabled: true, disableSignUp: true } as const;
  }

  /**
   * Refuses email sign-up with a message that names the way in, and creates the
   * smoke's password accounts before the first email sign-in when `testAccounts`
   * allows it.
   */
  static plugin(env: Env = process.env) {
    const accounts = EmailPassword.testAccounts(env);
    let seeded: Promise<void> | null = null;
    return {
      id: "aperture-email-password",
      hooks: {
        before: [
          {
            matcher: (ctx: { path?: string }) => ctx.path === EmailPassword.SIGN_UP_PATH,
            handler: createAuthMiddleware(async () => {
              throw new APIError("FORBIDDEN", {
                message: EmailPassword.SIGN_UP_CLOSED,
                code: EmailPassword.SIGN_UP_CLOSED_CODE,
              });
            }),
          },
          {
            matcher: (ctx: { path?: string }) =>
              accounts.length > 0 && ctx.path === EmailPassword.SIGN_IN_PATH,
            handler: createAuthMiddleware(async (ctx) => {
              seeded ??= EmailPassword.seed(ctx.context, accounts);
              await seeded;
            }),
          },
        ],
      },
    } satisfies BetterAuthPlugin;
  }

  /**
   * Password accounts for the launch smoke, now that it cannot sign up. Empty
   * unless `APERTURE_TEST_PASSWORD_ACCOUNTS` is set AND there is no
   * `DATABASE_URL` (the in-process PGlite a local build uses) AND
   * `BETTER_AUTH_URL` is a loopback address. A deployed site has a database
   * and a public URL, so this cannot turn on there.
   */
  static testAccounts(env: Env): TestPasswordAccount[] {
    const raw = env[EmailPassword.TEST_ACCOUNTS_ENV]?.trim();
    if (!raw) return [];
    let host = "";
    try {
      host = new URL(env.BETTER_AUTH_URL ?? "").hostname;
    } catch {
      host = "";
    }
    if (env.DATABASE_URL?.trim() || !LOOPBACK_HOSTS.has(host)) {
      console.error(
        `[auth] ${EmailPassword.TEST_ACCOUNTS_ENV} is ignored: it only works with no DATABASE_URL and a loopback BETTER_AUTH_URL.`,
      );
      return [];
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    if (!Array.isArray(parsed)) {
      console.error(`[auth] ${EmailPassword.TEST_ACCOUNTS_ENV} is not a JSON array of accounts.`);
      return [];
    }
    return parsed.filter(
      (a): a is TestPasswordAccount =>
        typeof a?.email === "string" &&
        typeof a?.password === "string" &&
        typeof a?.name === "string",
    );
  }

  /** Creates each account the way Better Auth's sign-up does, skipping ones that exist. */
  private static async seed(
    context: Parameters<Parameters<typeof createAuthMiddleware>[0]>[0]["context"],
    accounts: TestPasswordAccount[],
  ): Promise<void> {
    for (const account of accounts) {
      const email = account.email.toLowerCase();
      if (await context.internalAdapter.findUserByEmail(email)) continue;
      const user = await context.internalAdapter.createUser({
        email,
        name: account.name,
        emailVerified: false,
      });
      await context.internalAdapter.linkAccount({
        userId: user.id,
        providerId: "credential",
        accountId: user.id,
        password: await context.password.hash(account.password),
      });
    }
  }
}
