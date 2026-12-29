/**
 * Which address a request comes from. The limits for people without an account and those for
 * signing in count by it, so it has to be the visitor's own.
 *
 * It stands in a header that the host writes, and hosts differ. Vercel writes `x-forwarded-for`
 * itself: the address of whoever connected to it. Where that is another server, the visitor's
 * address is in a header of this server's own, such as Cloudflare's `cf-connecting-ip`, and
 * APERTURE_ADDRESS_HEADER names it.
 *
 * Which one is right cannot be told from in here, so `/api/health` says what it was asked with
 * (docs/live-site.md, "Each visitor by their own address").
 */
import { createHmac } from "node:crypto";
import { isIP } from "node:net";

const USUAL = ["x-forwarded-for", "x-real-ip"];

/** The header the setting names. Null: it is not set, or is no header's name. */
export function namedHeader(setting = process.env.APERTURE_ADDRESS_HEADER): string | null {
  const name = setting?.trim().toLowerCase() ?? "";
  return /^[a-z\d-]+$/.test(name) ? name : null;
}

/**
 * The same choice for Better Auth, which reads headers itself and passes over one that holds
 * several addresses. Without the setting it keeps its own: `x-forwarded-for`.
 */
export function signInAddress(named = namedHeader()) {
  return named ? { ipAddress: { ipAddressHeaders: [named, USUAL[0]!] } } : {};
}

/**
 * An address as the limits count it. A line with IPv6 has billions of them, all in one network, so
 * the network counts and not the one address.
 */
function counted(address: string): string {
  const bare = address.split("%")[0]!;
  if (isIP(bare) !== 6) return bare;
  const [start = "", end] = new URL(`http://[${bare}]`).hostname.slice(1, -1).split("::");
  const groups = start ? start.split(":") : [];
  if (end !== undefined) {
    const last = end ? end.split(":") : [];
    while (groups.length + last.length < 8) groups.push("0");
    groups.push(...last);
  }
  // An IPv4 address, written as IPv6.
  if (/^(?:0:){5}ffff:/.test(groups.join(":"))) {
    const [high, low] = groups.slice(6).map((group) => Number.parseInt(group, 16)) as [
      number,
      number,
    ];
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/** The first address a header holds, without its port. Null when it holds something else. */
function addressIn(value: string | null): string | null {
  const first = (value ?? "").split(",")[0]!.trim();
  const bare = /^\[(.+)\](?::\d+)?$/.exec(first)?.[1] ?? first.replace(/^([\d.]+):\d+$/, "$1");
  return isIP(bare) ? counted(bare) : null;
}

/** The visitor's address, and the header it was in. Null when no header holds one. */
export function visitorAddress(
  headers: Headers,
  named = namedHeader(),
): { header: string; address: string } | null {
  for (const header of named ? [named, ...USUAL] : USUAL) {
    const address = addressIn(headers.get(header));
    if (address) return { header, address };
  }
  return null;
}

/** What `/api/health` says about the request it is answering. */
export type VisitorReport = {
  /** The header the address is read from. Null: none holds one, as without a server in front. */
  header: string | null;
  /** Equal for two visitors when the limits take them for one. It does not give the address away. */
  code: string | null;
  /** Headers with another address in them. One of these can be the visitor's own. */
  others: string[];
};

/** `key` is this server's own: without it, trying all addresses would lead from the code to one. */
export function visitorReport(headers: Headers, key: Buffer, named = namedHeader()): VisitorReport {
  const visitor = visitorAddress(headers, named);
  const others = [...headers].flatMap(([name, value]) => {
    // The name a site is opened by can be an address too.
    const address = name.endsWith("host") ? null : addressIn(value);
    return address && address !== visitor?.address ? [name] : [];
  });
  return {
    header: visitor?.header ?? null,
    code: visitor
      ? createHmac("sha256", key).update(`shown ${visitor.address}`).digest("hex").slice(0, 8)
      : null,
    others,
  };
}
