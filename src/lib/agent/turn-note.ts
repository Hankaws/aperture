/**
 * A line under a finished turn. A slow answer is the model or the distance.
 * A certificate that runs out soon is named before the handshake fails.
 * Pure.
 */

/** A real turn. A one-word connection test uses a shorter limit of its own. */
export const SLOW_TURN_MS = 20_000;

/** Warn while there is still time to renew. */
export const CERT_SOON_DAYS = 14;

export function slowNote(ms: number, limit = SLOW_TURN_MS): string | null {
  if (!Number.isFinite(ms) || ms < limit) return null;
  const seconds = Math.round(ms / 1000);
  return `This took ${seconds} s. That is the model or the distance to it. A smaller model, or an endpoint closer to you, is usually faster.`;
}

export function certSoonNote(days: number): string | null {
  if (!Number.isFinite(days) || days > CERT_SOON_DAYS) return null;
  if (days < 0)
    return "This host's certificate has expired. The provider has to renew it, or publish a new address.";
  if (days === 0)
    return "This host's certificate expires today. Ask the provider to renew it before the next call fails.";
  const noun = days === 1 ? "day" : "days";
  return `This host's certificate expires in ${days} ${noun}. Renew it, or switch to the address the provider publishes, before the handshake starts failing.`;
}

export function joinNotes(...notes: Array<string | null | undefined>): string | null {
  const kept = notes.filter((note): note is string => Boolean(note));
  return kept.length > 0 ? kept.join(" ") : null;
}

/** Days from a certificate's `valid_to`, or null when the date cannot be read. */
export function daysUntil(validTo: string, now = Date.now()): number | null {
  const exp = Date.parse(validTo);
  if (!Number.isFinite(exp)) return null;
  return Math.floor((exp - now) / 86_400_000);
}
