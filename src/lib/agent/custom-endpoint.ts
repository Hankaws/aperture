/** OpenAI-compatible endpoints. Local ones are http on loopback; everything else is https. */
import { withoutEndSlash } from "../path-parts.ts";

export type CustomPreset = {
  id: "ollama" | "lmstudio" | "openrouter";
  label: string;
  base: string;
  model: string;
  needsKey: boolean;
};

export const CUSTOM_PRESETS: readonly CustomPreset[] = [
  {
    id: "ollama",
    label: "Ollama",
    base: "http://127.0.0.1:11434/v1",
    model: "llama3.1",
    needsKey: false,
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    base: "http://127.0.0.1:1234/v1",
    model: "local-model",
    needsKey: false,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    base: "https://openrouter.ai/api/v1",
    model: "openrouter/free",
    needsKey: true,
  },
];

/** IPv4 embedded in an IPv4-mapped IPv6 address, including the hex form `::ffff:a9fe:a9fe`. */
function mappedV4(host: string, prefix = "::ffff:"): string | null {
  const name =
    host
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .split("%")[0] ?? "";
  if (!name.startsWith(prefix)) return null;
  const rest = name.slice(prefix.length);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(rest)) return rest;
  const parts = rest.split(":");
  if (parts.length !== 2) return null;
  const hi = Number.parseInt(parts[0]!, 16);
  const lo = Number.parseInt(parts[1]!, 16);
  if (
    !Number.isFinite(hi) ||
    !Number.isFinite(lo) ||
    hi < 0 ||
    lo < 0 ||
    hi > 0xffff ||
    lo > 0xffff
  )
    return null;
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

function ipv4Parts(host: string): number[] | null {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!v4) return null;
  const n = v4.slice(1).map(Number);
  if (n.some((p) => p > 255)) return null;
  return n;
}

/** The IPv4 address that is really called: mapped, or as a network without IPv4 writes it (NAT64). */
function embeddedV4(host: string): string | null {
  return mappedV4(host) ?? mappedV4(host, "64:ff9b::");
}

/** The first two groups of an IPv6 address, as numbers. `::` stands for zeros. */
function v6Start(address: string): [number, number] {
  const groups = address.split("::")[0]!.split(":");
  const [first = 0, second = 0] = groups.map((group) => Number.parseInt(group, 16) || 0);
  return [first, second];
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function isLoopbackAddress(address: string): boolean {
  const name =
    address
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .split("%")[0] ?? "";
  const v4 = mappedV4(name) ?? name;
  return v4 === "::1" || ipv4Parts(v4)?.[0] === 127;
}

/**
 * Whether a custom endpoint whose base names `host` may connect to `address`,
 * once that host is resolved. A loopback base (Ollama, LM Studio) stays on
 * loopback; any other host has to resolve to public addresses only.
 */
export function customAddressAllowed(host: string, address: string): boolean {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (LOOPBACK_HOSTS.has(name)) return isLoopbackAddress(address);
  return !isPrivateAddress(address) && !isMetadataAddress(address);
}

/** Cloud metadata and link-local. Never a place an agent or a model may call. */
export function isMetadataAddress(host: string): boolean {
  const name =
    host
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .split("%")[0] ?? "";
  if (name === "metadata.google.internal" || name === "metadata.goog" || name.endsWith(".internal"))
    return true;
  const embedded = embeddedV4(name);
  if (embedded) return isMetadataAddress(embedded);
  // Link-local is fe80::/10, and one cloud answers on an address of its own besides.
  if (name.includes(":")) return v6Start(name)[0] >> 6 === 0x3fa || name === "fd00:ec2::254";
  const n = ipv4Parts(name);
  return Boolean(n && n[0] === 169 && n[1] === 254);
}

/** True for addresses a server must not call on a user's behalf. */
export function isPrivateAddress(host: string): boolean {
  const name =
    host
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .split("%")[0] ?? "";
  if (
    name === "localhost" ||
    name.endsWith(".localhost") ||
    name.endsWith(".local") ||
    name.endsWith(".internal")
  ) {
    return true;
  }
  const embedded = embeddedV4(name);
  if (embedded) return isPrivateAddress(embedded);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name) && !ipv4Parts(name)) return true;
  const n = ipv4Parts(name);
  if (n) {
    const [a, b, c] = n;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && (b === 168 || (b === 0 && c === 0))) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    // Networks under test, multicast and what is kept for later.
    if ((a === 198 && (b === 18 || b === 19)) || a >= 224) return true;
    return false;
  }
  if (name.includes(":")) {
    const [first, second] = v6Start(name);
    // The internet is 2000::/3. In it, 2001::/23 and 2002::/16 are for tunnels and protocols.
    if (first >> 13 !== 1) return true;
    return first === 0x2002 || (first === 0x2001 && (second < 0x200 || second === 0xdb8));
  }
  return false;
}

/**
 * A base URL we will POST `/chat/completions` to.
 * http is only loopback (Ollama, LM Studio). https must not be a private address.
 */
export function normalizeCustomBase(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  const host = url.hostname.toLowerCase();
  const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (url.protocol === "http:") {
    if (!loopback) return null;
  } else if (url.protocol !== "https:") {
    return null;
  } else if (isPrivateAddress(host)) {
    return null;
  }
  let path = withoutEndSlash(url.pathname);
  if (path.endsWith("/chat/completions")) path = path.slice(0, -"/chat/completions".length);
  return `${url.protocol}//${url.host}${path}`;
}

/**
 * Whether a key saved for the endpoint at `saved` may go to the one at `next`: only when that is the same
 * server. Left behind on a change of address, one company's key would be sent to another.
 */
export function sameEndpoint(saved: string | null | undefined, next: string): boolean {
  const [from, to] = [normalizeCustomBase(saved ?? ""), normalizeCustomBase(next)];
  return from !== null && to !== null && new URL(from).origin === new URL(to).origin;
}

/** The server an endpoint is on, as a person reads it: `openrouter.ai`, `127.0.0.1:11434`. */
export function endpointHost(base: string | null | undefined): string | null {
  const clean = normalizeCustomBase(base ?? "");
  return clean && new URL(clean).host;
}

/**
 * Whether a loopback base may be called. Loopback is the server's own
 * machine: Ollama on your laptop when you run Aperture there, but on a
 * shared deployment it reaches nobody's Ollama and only the server's own
 * local services. So it is on for local dev and off once deployed, unless
 * APERTURE_LOCAL_ENDPOINTS says otherwise.
 */
export function localEndpointsAllowed(env: Record<string, string | undefined>): boolean {
  if (env.APERTURE_LOCAL_ENDPOINTS === "1") return true;
  if (env.APERTURE_LOCAL_ENDPOINTS === "0") return false;
  return env.NODE_ENV !== "production" && !env.VERCEL;
}

export const LOCAL_ENDPOINTS_OFF =
  "Ollama and LM Studio only work when Aperture runs on your own machine. Use an https endpoint, " +
  "or set APERTURE_LOCAL_ENDPOINTS=1 on a server you run yourself.";

/** Model ids, including OpenRouter's `vendor/name` form. */
export function cleanCustomModel(raw: string): string | null {
  const model = raw.trim();
  if (!model || model.length > 120) return null;
  if (!/^[~A-Za-z0-9_.:@+/-]+$/.test(model)) return null;
  return model;
}

/** Loopback hosts run on this machine and need no key. Every other host does, including a free model. */
export function endpointNeedsKey(base: string): boolean {
  const normal = normalizeCustomBase(base);
  if (!normal) return false;
  const host = new URL(normal).hostname.toLowerCase();
  return host !== "localhost" && host !== "127.0.0.1" && host !== "::1";
}

/**
 * What to do when a custom endpoint turns the key away (401 or 403): with no
 * key sent, it needs one, as OpenRouter does ("No cookie auth credentials
 * found" says only that nothing came); with one, that key is wrong. Empty for
 * any other status.
 */
export function endpointKeyHint(status: number, keySent: boolean, base?: string): string {
  if (status !== 401 && status !== 403) return "";
  if (keySent) return " Check the endpoint's key in Settings, on the Models tab.";
  let host: string;
  try {
    host = new URL(base ?? "").hostname.toLowerCase();
  } catch {
    host = "";
  }
  if (host === "openrouter.ai") {
    return " OpenRouter still needs a key for a free model. Paste a free OpenRouter key in API key on this tab, then save.";
  }
  return " It needs an API key: add the endpoint's key in Settings, on the Models tab.";
}

/**
 * A 400 from OpenRouter whose model id has no vendor. `llama3.1` is an Ollama
 * name; OpenRouter's ids look like `google/gemma-4-31b-it:free`.
 */
export function endpointModelHint(
  status: number,
  base: string | undefined,
  model: string | undefined,
): string {
  if (status !== 400 || !model || model.includes("/") || !isOpenRouter(base)) return "";
  return ` "${model}" is an Ollama name. OpenRouter ids look like google/gemma-4-31b-it:free.`;
}

export function isOpenRouter(base: string | undefined): boolean {
  try {
    return new URL(base ?? "").hostname === "openrouter.ai";
  } catch {
    return false;
  }
}
