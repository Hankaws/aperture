/**
 * What the agent may run, and how often.
 *
 * The allowlist is the project's own `package.json` scripts plus a dependency
 * install. That covers the verification loop — install, typecheck, test, build
 * — with a surface small enough to reason about, and a cost per run that is
 * predictable rather than open-ended.
 *
 * One escalation path is deliberate and must stay understood: the agent can
 * propose an edit to `package.json`, and a run executes the snapshot including
 * staged edits, because verifying a staged edit is the entire point. So the
 * allowlist constrains *which* script names run, never what those scripts do.
 * The sandbox is the boundary, which is why `sandboxEnv` exists: nothing that
 * is a secret to this app may ever be handed to it.
 *
 * Network is a second allowlist, `SANDBOX_ALLOWED_DOMAINS`: package registries
 * and GitHub's tarball host, so an install can fetch dependencies and the code
 * under test cannot reach anything else. A run whose environment carries a
 * secret, or whose network list is wider than that, does not start until
 * someone passes `approved`.
 */

export type ScriptName = string;

export type RunPlan =
  | { ok: true; steps: Array<{ command: string; args: string[]; label: string }> }
  | { ok: false; error: string };

/** Script names that are never worth a sandbox run, whatever the project calls them. */
const DENY = new Set(["dev", "start", "preview", "serve", "watch"]);

/** Ceiling on a single run, independent of plan. A sandbox is billed by the second. */
export const MAX_RUN_MS = 300_000;
export const DEFAULT_RUN_MS = 120_000;

/**
 * Hosts a verify sandbox may reach, and why each one is there.
 * Anything else needs an explicit approval before the sandbox starts.
 */
export const SANDBOX_NETWORK: ReadonlyArray<{ host: string; why: string }> = [
  { host: "registry.npmjs.org", why: "npm package metadata and tarballs" },
  { host: "*.npmjs.org", why: "npm's other registry hosts" },
  { host: "registry.yarnpkg.com", why: "Yarn's registry" },
  { host: "codeload.github.com", why: "GitHub tarballs some installs download" },
];

export const SANDBOX_ALLOWED_DOMAINS = SANDBOX_NETWORK.map((entry) => entry.host);

const SECRET_ENV = /(^|_)(key|token|secret|password|passwd|database_url|session|credential)($|_)/i;

export function declaredScripts(files: Record<string, string>): ScriptName[] {
  const raw = files["package.json"];
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { scripts?: Record<string, string> };
    return Object.keys(parsed.scripts ?? {});
  } catch {
    return [];
  }
}

/**
 * Scripts worth offering the agent: declared, and not a long-running server.
 *
 * `dev`/`start` never terminate, so a run against them can only ever end in the
 * timeout — burning the full budget to learn nothing.
 */
export function runnableScripts(files: Record<string, string>): ScriptName[] {
  return declaredScripts(files)
    .filter((name) => !DENY.has(name))
    .sort();
}

export function isRunnable(files: Record<string, string>, script: string): boolean {
  return runnableScripts(files).includes(script);
}

/** Whether a lockfile lets the install be reproducible (`ci`) rather than resolved (`install`). */
export function installCommand(files: Record<string, string>): { command: string; args: string[] } {
  const hasLock = files["package-lock.json"] !== undefined;
  return {
    command: "npm",
    args: hasLock ? ["ci", "--no-audit", "--no-fund"] : ["install", "--no-audit", "--no-fund"],
  };
}

export function planRun(files: Record<string, string>, script: string): RunPlan {
  if (files["package.json"] === undefined) {
    return { ok: false, error: "This project has no package.json, so there is nothing to run." };
  }
  if (declaredScripts(files).length === 0) {
    return { ok: false, error: "package.json declares no scripts." };
  }
  if (DENY.has(script)) {
    return {
      ok: false,
      error: `"${script}" starts a server that never exits — it cannot be verified by a run.`,
    };
  }
  if (!isRunnable(files, script)) {
    const available = runnableScripts(files);
    return {
      ok: false,
      error: available.length
        ? `No script named "${script}". This project declares: ${available.join(", ")}.`
        : `No script named "${script}".`,
    };
  }
  const install = installCommand(files);
  return {
    ok: true,
    steps: [
      { ...install, label: "install" },
      { command: "npm", args: ["run", script], label: script },
    ],
  };
}

/**
 * The environment a sandbox is given.
 *
 * Deliberately closed: the agent can author a `package.json` script and have it
 * run, so anything readable in there is effectively public to whatever the
 * agent writes. No API keys, no database URL, no session token — ever.
 */
export function sandboxEnv(): Record<string, string> {
  return { CI: "1", NODE_ENV: "test", NPM_CONFIG_FUND: "false", NPM_CONFIG_AUDIT: "false" };
}

/** Env names that would hand a secret to code the agent just wrote. */
export function secretEnvNames(env: Record<string, string>): string[] {
  return Object.keys(env)
    .filter((name) => SECRET_ENV.test(name))
    .sort();
}

/**
 * Whether this sandbox run may start.
 *
 * The closed env and the registry allowlist start on their own. A secret in
 * the environment, or a host outside the allowlist, waits for `approved`.
 */
export function approvalForRun(input: {
  env: Record<string, string>;
  network: readonly string[];
  approved?: boolean;
}): { ok: true } | { ok: false; reason: string } {
  const allow = new Set<string>(SANDBOX_ALLOWED_DOMAINS);
  const extra = input.network.filter((host) => !allow.has(host));
  const secrets = secretEnvNames(input.env);
  if (extra.length === 0 && secrets.length === 0) return { ok: true };
  if (input.approved) return { ok: true };
  const why: string[] = [];
  if (extra.length) {
    why.push(
      `it would reach ${extra.join(", ")}, outside the package-registry allowlist (${SANDBOX_ALLOWED_DOMAINS.join(", ")})`,
    );
  }
  if (secrets.length) why.push(`its environment includes ${secrets.join(", ")}`);
  return { ok: false, reason: `Needs approval before it runs: ${why.join("; ")}.` };
}

const SCRIPT_HOST = /https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi;

function hostAllowed(host: string): boolean {
  return SANDBOX_ALLOWED_DOMAINS.some((rule) => {
    if (rule.startsWith("*.")) {
      const suffix = rule.slice(1);
      return host === rule.slice(2) || host.endsWith(suffix);
    }
    return host === rule;
  });
}

/** Hosts a script body would reach that are not package registries. */
export function hostsOutsideAllowlist(body: string): string[] {
  const found = new Set<string>();
  for (const match of body.matchAll(SCRIPT_HOST)) {
    const host = match[1]!.toLowerCase().replace(/\.$/, "");
    if (!hostAllowed(host)) found.add(host);
  }
  return [...found].slice(0, 8);
}

export function scriptBody(files: Record<string, string>, script: string): string | null {
  const raw = files["package.json"];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { scripts?: Record<string, string> };
    const body = parsed.scripts?.[script];
    return typeof body === "string" ? body : null;
  } catch {
    return null;
  }
}

/** What a card must show before this script may run. Null when the registries are enough. */
export function sandboxAsk(
  files: Record<string, string>,
  script: string,
): { script: string; body: string; hosts: string[] } | null {
  const body = scriptBody(files, script);
  if (!body) return null;
  const hosts = hostsOutsideAllowlist(body);
  if (hosts.length === 0) return null;
  return { script, body: body.slice(0, 500), hosts };
}

export function clampTimeout(requested: number | undefined): number {
  if (!requested || !Number.isFinite(requested)) return DEFAULT_RUN_MS;
  return Math.max(10_000, Math.min(MAX_RUN_MS, Math.floor(requested)));
}
