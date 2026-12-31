/**
 * An older password account never had its address confirmed, so a sign-in with Google is not joined
 * to it (`./account-linking`). Its owner can add Google from inside the account instead: Better
 * Auth only adds it while that session lasts, and only when Google gives the same address.
 *
 * Better Auth would leave the address unconfirmed until the next sign-in with Google. This confirms
 * it at once. It runs on Better Auth's check of what a provider said, and asks for three things:
 * Google is being added to an account, Google says the address is confirmed, and it is the
 * address of that very account. It refuses nothing itself. No `@/` imports: the tests run it
 * against real Better Auth.
 */
import type { BetterAuthOptions } from "better-auth";

const GOOGLE = new Set(["google", "grok-google"]);

type CheckProfile = NonNullable<NonNullable<BetterAuthOptions["user"]>["validateUserInfo"]>;

export const confirmAddedEmail: CheckProfile = async ({ user, source }, ctx) => {
  if (source.action !== "link-account" || !GOOGLE.has(source.oauth?.providerId ?? "")) return;
  if (user.emailVerified !== true) return;
  if (typeof user.id !== "string" || typeof user.email !== "string") return;
  const { internalAdapter } = ctx.context;
  const account = await internalAdapter.findUserById(user.id);
  if (!account || account.emailVerified) return;
  if (account.email.toLowerCase() !== user.email.toLowerCase()) return;
  await internalAdapter.updateUser(account.id, { emailVerified: true });
};

/** The Google of this site: its own, or the one behind Grok's sign-in. Null when it has neither. */
export function googleProvider(modes: { direct: boolean; broker: boolean }): string | null {
  return modes.direct ? "google" : modes.broker ? "grok-google" : null;
}

/**
 * Whether adding Google can confirm this address: a password account's that was never confirmed.
 * X has none, and gives a stand-in instead.
 */
export function canConfirmEmail(
  user: { email?: string | null; emailVerified?: boolean } | null | undefined,
  linked: readonly { providerId: string }[] | null,
): boolean {
  if (!user?.email || user.emailVerified !== false || !linked) return false;
  if (user.email.endsWith(".invalid") || linked.some((one) => GOOGLE.has(one.providerId)))
    return false;
  return linked.some((one) => one.providerId === "credential");
}

/** What to say when the person comes back from Google without it being added. */
export function addGoogleProblem(code: string): string {
  if (code === "email_does_not_match")
    return "That Google account has another address. Pick the one with this account's address.";
  if (code === "account_already_linked_to_different_user")
    return "That Google account already signs in to another Aperture account.";
  if (code === "access_denied") return "Google was not added. Nothing changed.";
  return "Google could not be added. Try again.";
}
