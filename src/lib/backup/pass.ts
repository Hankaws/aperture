/**
 * The pass for putting a copy back. The site hands it out locked with the key that locks the
 * copies, so only whoever can open a copy can use it, and that key never leaves their computer.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { secretKeys } from "../security/secrets.server.ts";

const HOLDS_MS = 2 * 3_600_000;

function sign(until: number): Buffer {
  const { current, legacy } = secretKeys();
  return createHmac("sha256", current?.key ?? legacy)
    .update(`aperture-restore:${until}`)
    .digest();
}

export function newPass(now = Date.now()): string {
  const until = now + HOLDS_MS;
  return `${until}.${sign(until).toString("base64url")}`;
}

export function passHolds(authorization: string | null, now = Date.now()): boolean {
  const [, until, signed] = /^Bearer (\d{13})\.([\w-]{43})$/.exec(authorization ?? "") ?? [];
  if (!until || !signed || Number(until) < now) return false;
  return timingSafeEqual(Buffer.from(signed, "base64url"), sign(Number(until)));
}
