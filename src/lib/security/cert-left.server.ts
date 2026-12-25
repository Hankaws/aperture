/**
 * How many days a host's certificate has left. Checked on the addresses the
 * name resolves to now, and only when every one of them is allowed, the same
 * rule as a pinned fetch. A failure here is silence: the turn already has
 * its own error. Nothing is cached across a restart.
 */
import { lookup } from "node:dns/promises";
import tls from "node:tls";
import { certSoonNote, daysUntil, joinNotes, slowNote } from "@/lib/agent/turn-note";
import {
  isMetadataAddress,
  isPrivateAddress,
  localEndpointsAllowed,
} from "@/lib/agent/custom-endpoint";

const HOUR = 60 * 60 * 1000;
/** Addresses remembered for that hour; past it the oldest go. */
const CACHE_MAX = 500;
const cache = new Map<string, { at: number; days: number | null }>();

function allowed(address: string, local: boolean): boolean {
  if (isMetadataAddress(address)) return false;
  return local || !isPrivateAddress(address);
}

function readCert(host: string, address: string, port: number): Promise<number | null> {
  return new Promise((resolve) => {
    const socket = tls.connect({ host: address, port, servername: host, timeout: 3000 }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      resolve(cert?.valid_to ? daysUntil(cert.valid_to) : null);
    });
    const stop = () => {
      socket.destroy();
      resolve(null);
    };
    socket.on("error", stop);
    socket.on("timeout", stop);
  });
}

/** Days left on `base`, or null when there is no certificate to read. */
export async function certDaysLeft(
  rawBase: string,
  env: Record<string, string | undefined> = process.env,
): Promise<number | null> {
  let url: URL;
  try {
    url = new URL(rawBase);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const local = localEndpointsAllowed(env);
  let records: Array<{ address: string }>;
  try {
    records = await lookup(url.hostname, { all: true });
  } catch {
    return null;
  }
  const addresses = records.map((rec) => rec.address);
  if (addresses.length === 0 || addresses.some((address) => !allowed(address, local))) return null;
  const port = url.port ? Number(url.port) : 443;
  if (!Number.isInteger(port) || port < 1) return null;
  return readCert(url.hostname, addresses[0]!, port);
}

/** The same host is not opened again within the hour. */
export async function cachedCertDays(rawBase: string): Promise<number | null> {
  const hit = cache.get(rawBase);
  if (hit && Date.now() - hit.at < HOUR) return hit.days;
  const days = await certDaysLeft(rawBase);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(rawBase, { at: Date.now(), days });
  return days;
}

/** Starts the certificate read now, so a turn can overlap it with the model call. */
export function watchCert(base: string | undefined): Promise<number | null> {
  if (!base?.startsWith("https://")) return Promise.resolve(null);
  return cachedCertDays(base).catch(() => null);
}

/**
 * The line under a finished turn. Waits only a moment for the certificate,
 * which should already have been started with `watchCert`.
 */
export async function asideFrom(
  ms: number,
  cert: Promise<number | null>,
  limit?: number,
): Promise<string | null> {
  const days = await Promise.race([
    cert,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 200)),
  ]);
  return joinNotes(slowNote(ms, limit), days === null ? null : certSoonNote(days));
}

/**
 * The line under a finished turn: slow, a certificate that is about to run
 * out, both, or nothing. Prefer `watchCert` before the call and `asideFrom`
 * after, so this wait is not added to the answer.
 */
export async function turnAside(
  base: string | undefined,
  ms: number,
  limit?: number,
): Promise<string | null> {
  return asideFrom(ms, watchCert(base), limit);
}
