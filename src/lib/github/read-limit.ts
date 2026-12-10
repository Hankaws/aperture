/**
 * What `/check` says when GitHub's hourly limit stops it from reading a pull request's diff, by
 * whose limit it was. Without a token, or with the site's own read token, every visitor shares
 * one limit, and connecting a GitHub account gives the check that account's own: `connect` says
 * the page may offer it. With the visitor's own account it is their limit that is used up.
 */
export type Reader = "account" | "site" | "none";

const NOT_SERVED = "GitHub is not serving this pull request's diff right now";

export function limitedResult(reader: Reader): { ok: false; error: string; connect?: true } {
  if (reader === "account")
    return {
      ok: false,
      error: `${NOT_SERVED}, and your GitHub account's hourly limit is used up. Try again within the hour.`,
    };
  return {
    ok: false,
    error:
      reader === "site"
        ? `${NOT_SERVED}, and the hourly limit this site reads GitHub with is used up. Try again within the hour.`
        : `${NOT_SERVED}, and its hourly limit for reads without a token is used up. Try again within the hour.`,
    connect: true,
  };
}
