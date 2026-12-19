/**
 * Newly added packages, looked up on the public npm registry: a name the
 * registry does not have is treated as likely made up (red); one published
 * very recently, or with very few downloads, is worth a look. Private
 * registries and install specs that are not a registry version (workspace,
 * file, git, a URL) are left alone. A failed lookup is reported as one, never
 * as a pass and never as red.
 *
 * Pure judging lives here so /check and Agent Check share it. The fetch is
 * injected, and results are cached by package name.
 */

export const DEP_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

/** A package first published this recently is treated as new, even if it exists. */
export const RECENT_DAYS = 7;
/** Weekly downloads at or below this are treated as very low adoption. */
export const LOW_WEEKLY_DOWNLOADS = 100;
const LOOKUP_LIMIT = 30;
const CONCURRENCY = 6;
const TIMEOUT_MS = 8_000;
const HIT_MS = 60 * 60_000;
const MISS_MS = 5 * 60_000;
const ERROR_MS = 30_000;
const AGENT = "aperture-agent-check";
const NPM_HOSTS = new Set(["registry.npmjs.org", "registry.yarnpkg.com"]);

export type AddedDep = { name: string; spec: string; path: string };

export type RegistryLookup =
  | { state: "missing" }
  | { state: "found"; created: Date | null; weeklyDownloads: number | null }
  | { state: "error" };

export type PackageJudgement =
  | { kind: "red"; what: string }
  | { kind: "look"; what: string }
  | { kind: "error"; what: string }
  | { kind: "ok" }
  | { kind: "skip" };

export type RegistryFinding = { level: "red" | "look"; path: string; what: string };

type Edit = { path: string; newText: string; deleted?: boolean };

const PACKAGE = /(^|\/)package\.json$/;
const NPM_LOCK = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json)$/;
/** A version specifier that is not a registry version, so the public registry does not apply. */
const SKIP_SPEC =
  /^(?:workspace:|file:|link:|portal:|catalog:|npm:|jsr:|patch:|git(?:\+[a-z]+)?:|github:|gitlab:|bitbucket:|gist:|https?:)/i;
/** `user/repo` or `user/repo#sha`, the informal GitHub form. */
const GITHUB_SHORTHAND = /^[\w.-]+\/[\w.-]+(?:#.*)?$/;
const VALID_NAME = /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i;
const ADDED_WHAT = /^adds (?:a dependency|\d+ dependencies):/;

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function json(text: string | undefined): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return record(value);
  } catch {
    return null;
  }
}

function names(list: string[], max = 4): string {
  const shown = list.slice(0, max);
  return shown.join(", ") + (list.length > max ? ` and ${list.length - max} more` : "");
}

/** Direct dependencies declared in a package.json, by name to the version specifier. */
export function declaredDependencies(text: string | undefined): Map<string, string> {
  const data = json(text);
  const out = new Map<string, string>();
  if (!data) return out;
  for (const field of DEP_FIELDS) {
    for (const [name, spec] of Object.entries(record(data[field]))) {
      if (typeof spec === "string") out.set(name, spec);
    }
  }
  return out;
}

/**
 * Direct dependencies in a package-lock.json (or npm-shrinkwrap) at the
 * root package, when the lockfile is v2 or v3 and holds them there.
 */
export function lockfileDirectDependencies(text: string | undefined): Map<string, string> {
  const data = json(text);
  const root = record(record(data?.packages)[""]);
  const out = new Map<string, string>();
  for (const field of DEP_FIELDS) {
    for (const [name, spec] of Object.entries(record(root[field]))) {
      if (typeof spec === "string") out.set(name, spec);
    }
  }
  return out;
}

/** Packages the change adds in `package.json` files, and in a lockfile when one is already in hand. */
export function addedDependencies(files: Record<string, string>, edits: Edit[]): AddedDep[] {
  const afterFiles: Record<string, string> = { ...files };
  for (const edit of edits) {
    if (edit.deleted) delete afterFiles[edit.path];
    else afterFiles[edit.path] = edit.newText;
  }
  const seen = new Set<string>();
  const out: AddedDep[] = [];
  const add = (dep: AddedDep) => {
    const key = `${dep.path}\0${dep.name}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(dep);
  };
  for (const edit of edits) {
    if (edit.deleted) continue;
    if (PACKAGE.test(edit.path)) {
      const was = declaredDependencies(files[edit.path]);
      const now = declaredDependencies(edit.newText);
      for (const [name, spec] of now) if (!was.has(name)) add({ name, spec, path: edit.path });
    }
  }
  for (const edit of edits) {
    if (edit.deleted || !NPM_LOCK.test(edit.path)) continue;
    const was = lockfileDirectDependencies(files[edit.path]);
    const now = lockfileDirectDependencies(edit.newText);
    if (now.size === 0) continue;
    const dir = edit.path.includes("/") ? edit.path.slice(0, edit.path.lastIndexOf("/") + 1) : "";
    const pkgPath = `${dir}package.json`;
    const declared = declaredDependencies(afterFiles[pkgPath]);
    for (const [name, spec] of now) {
      if (was.has(name) || declared.has(name)) continue;
      add({ name, spec, path: edit.path });
    }
  }
  return out;
}

function parseNpmrc(text: string | undefined): {
  defaultRegistry: string | null;
  scopes: Map<string, string>;
} {
  const scopes = new Map<string, string>();
  let defaultRegistry: string | null = null;
  if (!text) return { defaultRegistry, scopes };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/[;#].*$/, "").trim();
    if (!line) continue;
    const scoped = /^(@[a-z0-9._-]+):registry=(.+)$/i.exec(line);
    if (scoped) {
      scopes.set(scoped[1]!.toLowerCase(), scoped[2]!.trim());
      continue;
    }
    const fallback = /^registry=(.+)$/i.exec(line);
    if (fallback) defaultRegistry = fallback[1]!.trim();
  }
  return { defaultRegistry, scopes };
}

function registryHost(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isPublicNpm(url: string): boolean {
  const host = registryHost(url);
  return host !== null && NPM_HOSTS.has(host);
}

/**
 * Why this package should not be looked up on the public npm registry, or
 * null when it should. A private registry, or a specifier that is not a
 * registry version, cannot be judged from registry.npmjs.org.
 */
export function skipReason(dep: AddedDep, npmrc?: string): string | null {
  const spec = dep.spec.trim();
  if (SKIP_SPEC.test(spec) || GITHUB_SHORTHAND.test(spec))
    return "installed from a URL, workspace, file or repository, not the public registry";
  if (!VALID_NAME.test(dep.name) || dep.name.length > 214)
    return "not a package name the registry would hold";
  const maps = parseNpmrc(npmrc);
  const slash = dep.name.indexOf("/");
  const scope =
    dep.name.startsWith("@") && slash > 0 ? dep.name.slice(0, slash).toLowerCase() : null;
  const scoped = scope ? maps.scopes.get(scope) : undefined;
  if (scoped && !isPublicNpm(scoped)) return "installed from a private registry";
  if (!scoped && maps.defaultRegistry && !isPublicNpm(maps.defaultRegistry))
    return "installed from a private registry";
  return null;
}

function daysAgo(created: Date, now: Date): number {
  return Math.floor((now.getTime() - created.getTime()) / 86_400_000);
}

/** How a looked-up package (or a failed lookup) should be reported. */
export function judgePackage(
  dep: AddedDep,
  lookup: RegistryLookup | null,
  skipped: string | null,
  now: Date = new Date(),
): PackageJudgement {
  if (skipped) return { kind: "skip" };
  if (!lookup || lookup.state === "error")
    return { kind: "error", what: `couldn't check ${dep.name} on the npm registry` };
  if (lookup.state === "missing")
    return {
      kind: "red",
      what: `${dep.name} does not exist on the npm registry (likely a made-up name)`,
    };
  const reasons: string[] = [];
  if (lookup.created && daysAgo(lookup.created, now) < RECENT_DAYS) {
    const days = Math.max(0, daysAgo(lookup.created, now));
    reasons.push(
      days === 0
        ? `${dep.name} was first published today`
        : `${dep.name} was first published ${days} day${days === 1 ? "" : "s"} ago`,
    );
  }
  if (lookup.weeklyDownloads !== null && lookup.weeklyDownloads <= LOW_WEEKLY_DOWNLOADS) {
    const n = lookup.weeklyDownloads;
    reasons.push(`${dep.name} has very few downloads (${n} in the last week)`);
  }
  if (reasons.length > 0) return { kind: "look", what: reasons.join("; ") };
  return { kind: "ok" };
}

/** Findings that only say a dependency was added, before the registry was asked. */
export function isAddedDependencyFinding(finding: { level: string; what: string }): boolean {
  return finding.level === "look" && ADDED_WHAT.test(finding.what);
}

export type RegistrySafety = {
  findings: RegistryFinding[];
  /** New packages that exist and are established, named for a passing Safety row. */
  confirmed: string[];
  /** Lookups that failed, with no red or look finding from packages. */
  couldntCheck: string[];
};

/**
 * Safety findings with registry results in place of the generic "adds a
 * dependency" line: missing names are red, recent or little-used names are
 * worth a look, and names that could not be reached are listed, never passed
 * off as fine. Packages that were not looked up keep the generic line.
 */
export function registryFindings(
  findings: RegistryFinding[],
  judged: Array<{ dep: AddedDep; judgement: PackageJudgement }>,
): RegistrySafety {
  const leftover = judged.filter((row) => row.judgement.kind === "skip").map((row) => row.dep.name);
  const kept = findings.filter((finding) => {
    if (!isAddedDependencyFinding(finding)) return true;
    return leftover.length > 0;
  });
  const next = kept.map((finding) => {
    if (!isAddedDependencyFinding(finding) || leftover.length === 0) return finding;
    const word =
      leftover.length === 1
        ? `adds a dependency: ${leftover[0]} (check it is the package you meant)`
        : `adds ${leftover.length} dependencies: ${names(leftover)} (check they are the packages you meant)`;
    return { ...finding, what: word };
  });
  const confirmed: string[] = [];
  const couldntCheck: string[] = [];
  for (const { dep, judgement } of judged) {
    if (judgement.kind === "red" || judgement.kind === "look")
      next.push({
        level: judgement.kind === "red" ? "red" : "look",
        path: dep.path,
        what: judgement.what,
      });
    else if (judgement.kind === "error") couldntCheck.push(dep.name);
    else if (judgement.kind === "ok") confirmed.push(dep.name);
  }
  return {
    findings: [
      ...next.filter((finding) => finding.level === "red"),
      ...next.filter((finding) => finding.level === "look"),
    ],
    confirmed,
    couldntCheck,
  };
}

export function formatNames(list: string[], max = 4): string {
  return names(list, max);
}

export function judgeAdded(
  added: AddedDep[],
  lookups: Map<string, RegistryLookup>,
  npmrc?: string,
  now?: Date,
): Array<{ dep: AddedDep; judgement: PackageJudgement }> {
  return added.map((dep) => {
    const skipped = skipReason(dep, npmrc);
    const lookup = skipped ? null : (lookups.get(dep.name) ?? { state: "error" as const });
    return { dep, judgement: judgePackage(dep, lookup, skipped, now) };
  });
}

type CacheEntry = { at: number; result: RegistryLookup };
const cache = new Map<string, CacheEntry>();

export function resetRegistryCache(): void {
  cache.clear();
}

function cached(name: string, now: number): RegistryLookup | null {
  const hit = cache.get(name.toLowerCase());
  if (!hit) return null;
  const ttl =
    hit.result.state === "found" ? HIT_MS : hit.result.state === "missing" ? MISS_MS : ERROR_MS;
  if (now - hit.at > ttl) {
    cache.delete(name.toLowerCase());
    return null;
  }
  return hit.result;
}

function store(name: string, result: RegistryLookup, now: number): RegistryLookup {
  cache.set(name.toLowerCase(), { at: now, result });
  return result;
}

export type RegistryFetch = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

async function getJson(
  fetchImpl: RegistryFetch,
  url: string,
): Promise<
  { ok: true; status: number; body: unknown } | { ok: false; status: number } | { error: true }
> {
  try {
    const res = await fetchImpl(url, {
      headers: { "User-Agent": AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, status: res.status, body: await res.json() };
  } catch {
    return { error: true };
  }
}

function createdOf(body: unknown): Date | null {
  const time = record(record(body).time);
  const raw = typeof time.created === "string" ? time.created : null;
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function downloadsOf(body: unknown): number | null {
  const n = record(body).downloads;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
}

async function lookupOne(
  name: string,
  fetchImpl: RegistryFetch,
  now: number,
): Promise<RegistryLookup> {
  const hit = cached(name, now);
  if (hit) return hit;
  const encoded = encodeURIComponent(name);
  const packument = await getJson(fetchImpl, `https://registry.npmjs.org/${encoded}`);
  if ("error" in packument) return store(name, { state: "error" }, now);
  if (!packument.ok) {
    if (packument.status === 404 || packument.status === 410)
      return store(name, { state: "missing" }, now);
    return store(name, { state: "error" }, now);
  }
  const created = createdOf(packument.body);
  const downloads = await getJson(
    fetchImpl,
    `https://api.npmjs.org/downloads/point/last-week/${encoded}`,
  );
  const weeklyDownloads =
    downloads && "ok" in downloads && downloads.ok ? downloadsOf(downloads.body) : null;
  return store(name, { state: "found", created, weeklyDownloads }, now);
}

/** Look up each name on the public npm registry, with a short cache, at most 30 names. */
export async function lookupPackages(
  namesToCheck: string[],
  options: { fetch?: RegistryFetch; now?: number } = {},
): Promise<Map<string, RegistryLookup>> {
  const fetchImpl = options.fetch ?? (globalThis.fetch as RegistryFetch);
  const now = options.now ?? Date.now();
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const name of namesToCheck) {
    const key = name.toLowerCase();
    if (seen.has(key) || !VALID_NAME.test(name)) continue;
    seen.add(key);
    unique.push(name);
    if (unique.length >= LOOKUP_LIMIT) break;
  }
  const out = new Map<string, RegistryLookup>();
  let next = 0;
  async function worker() {
    while (next < unique.length) {
      const name = unique[next++]!;
      out.set(name, await lookupOne(name, fetchImpl, now));
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, unique.length) }, worker));
  return out;
}

/** `.npmrc` text at the project root, if the known files hold it. */
export function npmrcFrom(files: Record<string, string>): string | undefined {
  return files[".npmrc"];
}
