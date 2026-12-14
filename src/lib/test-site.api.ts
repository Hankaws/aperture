import { createServerFn } from "@tanstack/react-start";

/**
 * Whether this server is a test site: one with the launch smoke's password accounts, which only
 * turn on with no DATABASE_URL and a loopback BETTER_AUTH_URL (`EmailPassword.testAccounts`). A
 * deployed site has a database and a public URL, so pages behind this are never served there.
 */
export const isTestSite = createServerFn({ method: "GET" }).handler(async () => {
  const { EmailPassword } = await import("./auth/email-password");
  return EmailPassword.testAccounts(process.env).length > 0;
});
