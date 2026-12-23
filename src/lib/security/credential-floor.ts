import { RuntimeDatabaseUnavailableError } from "../runtime-database.ts";

/**
 * The operator's own cutoff for sessions, agent tokens and sandbox approvals.
 *
 * The isolated restore replay stores a cutoff in the database it recovers
 * (migration 0047). A database restored any other way, such as a provider's
 * point-in-time restore under its ordinary name, carries no such mark, and
 * nothing inside it can say it is old. This one is kept outside the database.
 */
export const CREDENTIAL_FLOOR_ENV = "APERTURE_CREDENTIALS_NOT_BEFORE";

const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/;
const CLOCK_SKEW_MS = 5 * 60_000;

/**
 * The cutoff as an ISO time, or null when unset. A value that is not a UTC time,
 * or lies in the future, refuses access: ignoring it would let through exactly
 * what the operator meant to cut off.
 */
export function operatorCredentialFloor(
  env: Record<string, string | undefined> = process.env,
  now = Date.now(),
): string | null {
  const raw = env[CREDENTIAL_FLOOR_ENV]?.trim();
  if (!raw) return null;
  const time = UTC_TIME.test(raw) ? Date.parse(raw) : Number.NaN;
  if (Number.isNaN(time) || time > now + CLOCK_SKEW_MS) {
    console.error(
      `[auth] ${CREDENTIAL_FLOOR_ENV} must be a past UTC time such as 2026-01-31T09:00:00Z. Refusing sessions and tokens until it is fixed.`,
    );
    throw new RuntimeDatabaseUnavailableError();
  }
  return new Date(time).toISOString();
}
