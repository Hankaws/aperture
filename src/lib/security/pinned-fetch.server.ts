import { lookup } from "node:dns/promises";
import { Agent } from "undici";
import { isRecord } from "../guards.ts";

/** The name leads nowhere this server may connect to. */
class AddressRefused extends Error {}
/** What a failed connection says. Codes that a line dropped later can give too are left out. */
const NO_CONNECTION = ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"];

/** Whether a fetch failed before there was a connection, so that nothing was sent. */
export function neverSent(error: unknown): boolean {
  if (error instanceof AddressRefused) return true;
  const cause = error instanceof Error ? error.cause : null;
  return isRecord(cause) && NO_CONNECTION.includes(String(cause.code));
}

/** The other side's certificate was turned down. That ends the handshake, so nothing was sent either. */
export function badCertificate(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : null;
  return (
    isRecord(cause) &&
    /^(CERT_|ERR_TLS_CERT_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_)/.test(String(cause.code))
  );
}

export type PinnedResponse = { response: Response; close: () => Promise<void> };

/**
 * The most that is read of one reply, once unpacked. No honest one comes near it, but the
 * other side is a server that someone else runs, and all of it is held in memory here. A
 * caller can have a lower limit of its own.
 */
const MAX_REPLY_BYTES = 16_000_000;

function limited(response: Response): Response {
  if (!response.body) return response;
  let read = 0;
  const limit = new TransformStream<Uint8Array, Uint8Array>({
    transform(part, controller) {
      read += part.byteLength;
      if (read <= MAX_REPLY_BYTES) return controller.enqueue(part);
      controller.error(new Error("The server sent more than 16 MB. The rest was not read."));
    },
  });
  const reply = new Response(response.body.pipeThrough(limit));
  // All else as it came: a new Response does not take every status, such as LinkedIn's 999.
  for (const name of ["status", "statusText", "ok", "headers", "url"] as const)
    Object.defineProperty(reply, name, { value: response[name] });
  return reply;
}

/** Every address a name resolves to right now. */
export async function resolveAll(host: string): Promise<string[]> {
  try {
    return (await lookup(host, { all: true })).map((rec) => rec.address);
  } catch {
    throw new AddressRefused("Could not resolve that address.");
  }
}

/**
 * Fetch a URL on the server's behalf, connecting only to the addresses its host
 * resolves to now, and only when every one of them passes `allowed`.
 *
 * Checking a name and then fetching it looks the name up twice, and a host can
 * answer the second lookup with a private address (DNS rebinding). Connecting
 * to the checked answer closes that. Redirects are never followed: a public host
 * could otherwise bounce the request, and its credentials, to a private one.
 *
 * Call `close` once the body has been read. A caller that passes a streamed body
 * on can skip it: the connection closes when the body ends and the pool idles out.
 */
export async function pinnedFetch(
  url: string | URL,
  init: RequestInit,
  allowed: (address: string) => boolean,
  resolve: (host: string) => Promise<string[]> = resolveAll,
): Promise<PinnedResponse> {
  const target = new URL(url);
  const host = bare(target.hostname);
  const addresses = await resolve(host);
  if (addresses.length === 0 || addresses.some((address) => !allowed(address))) {
    throw new AddressRefused("That address is not allowed.");
  }
  const dispatcher = new Agent({
    keepAliveTimeout: 1000,
    connect: {
      lookup(hostname, _options, callback) {
        if (bare(hostname) !== host) {
          callback(new Error("unexpected host"), "");
          return;
        }
        callback(
          null,
          addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
        );
      },
    },
  });
  try {
    const response = await fetch(target, {
      ...init,
      redirect: "manual",
      dispatcher,
    } as RequestInit);
    return { response: limited(response), close: () => dispatcher.close() };
  } catch (err) {
    await dispatcher.close();
    throw err;
  }
}

function bare(host: string): string {
  return host.toLowerCase().replace(/^\[|\]$/g, "");
}
