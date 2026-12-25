/** Shared guards: secret-looking paths and tokens never go to a model. */
import { withoutKeys, withoutPrivateKeys } from "./key-shapes.ts";
import { withoutNamed } from "./named-secrets.ts";

/** What a model sees in place of a value. */
export const MARK = /\[redacted(?: private key)?\]/;

const SKIP_SECRET_FILES = new Set([
  ".netrc",
  "_netrc",
  ".npmrc",
  ".pypirc",
  ".git-credentials",
  ".pgpass",
  "pgpass.conf",
  ".my.cnf",
  ".mylogin.cnf",
  ".s3cfg",
  ".boto",
  ".vault-token",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "credentials.json",
  "service-account.json",
  "wallet.dat",
]);

/** Where a tool keeps its sign-in under a name that says nothing by itself. */
const SKIP_SECRET_ENDS = [
  ".aws/credentials",
  ".cargo/credentials",
  ".cargo/credentials.toml",
  ".docker/config.json",
  ".gem/credentials",
  ".kube/config",
  ".streamlit/secrets.toml",
];

const SKIP_SECRET_EXT = new Set([
  "pem",
  "p12",
  "pfx",
  "key",
  "ppk",
  "kdbx",
  "jks",
  "keystore",
  "ovpn",
]);

export function safeRelPath(path: string): string | null {
  const n = path.replace(/\\/g, "/").replace(/^\//, "").replace(/\0/g, "");
  if (!n || n.length > 240) return null;
  const parts = n.split("/").filter((p) => p && p !== ".");
  if (parts.length === 0) return null;
  if (parts.some((p) => p === ".." || p === "~")) return null;
  return parts.join("/");
}

export function isSecretPath(path: string): boolean {
  const safe = safeRelPath(path);
  if (!safe) return true;
  const base = (safe.split("/").pop() ?? safe).toLowerCase();
  if (SKIP_SECRET_FILES.has(base)) return true;
  // `.dev.vars` is what Cloudflare's tools read in place of `.env`.
  for (const env of [".env", ".dev.vars"])
    if (base.startsWith(env) && base !== `${env}.example`) return true;
  // What was typed in a shell or a database's prompt.
  if (/^\..*_history$/.test(base)) return true;
  if (base.includes("service-account") && base.endsWith(".json")) return true;
  const whole = `/${safe.toLowerCase()}`;
  if (SKIP_SECRET_ENDS.some((end) => whole.endsWith(`/${end}`))) return true;
  const dot = base.lastIndexOf(".");
  const ext = dot >= 0 ? base.slice(dot + 1) : "";
  return SKIP_SECRET_EXT.has(ext);
}

/**
 * Text with keys, tokens and passwords replaced by [redacted]. Pass the file's
 * path when there is one: in code, only quoted values are secrets. With
 * `keepLines` every line keeps its number, also below a private key.
 */
export function redactSecrets(
  text: string,
  path?: string,
  { keepLines = false }: { keepLines?: boolean } = {},
): string {
  if (!text) return text;
  return withoutKeys(withoutNamed(withoutPrivateKeys(text, keepLines), path));
}

export function sanitizeFileMap(files: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) {
    const safe = safeRelPath(path);
    if (!safe || isSecretPath(safe)) continue;
    out[safe] = redactSecrets(typeof content === "string" ? content : "", safe);
  }
  return out;
}
