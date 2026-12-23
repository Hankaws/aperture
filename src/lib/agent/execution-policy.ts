/**
 * Capability policy is independent from autonomy. Autonomy controls how
 * independently an agent may work; this policy defines which capabilities
 * the project permits, regardless of the autonomy mode.
 */
export type ProjectExecutionPolicy = {
  allowScripts: boolean;
  allowExternalNetwork: boolean;
  allowMcp: boolean;
  allowBackgroundJobs: boolean;
};

export const DEFAULT_PROJECT_EXECUTION_POLICY: ProjectExecutionPolicy = {
  allowScripts: true,
  allowExternalNetwork: true,
  allowMcp: true,
  allowBackgroundJobs: true,
};

/** A project restored from a backup, until its owner confirms its settings. */
export const HELD_EXECUTION_POLICY: ProjectExecutionPolicy = {
  allowScripts: false,
  allowExternalNetwork: false,
  allowMcp: false,
  allowBackgroundJobs: false,
};

/** Missing policy rows preserve existing behavior; malformed values fail closed. */
export function normalizeExecutionPolicy(
  value: Partial<Record<keyof ProjectExecutionPolicy, unknown>> | null | undefined,
): ProjectExecutionPolicy {
  if (!value) return { ...DEFAULT_PROJECT_EXECUTION_POLICY };
  return {
    allowScripts: typeof value.allowScripts === "boolean" ? value.allowScripts : false,
    allowExternalNetwork:
      typeof value.allowExternalNetwork === "boolean" ? value.allowExternalNetwork : false,
    allowMcp: typeof value.allowMcp === "boolean" ? value.allowMcp : false,
    allowBackgroundJobs:
      typeof value.allowBackgroundJobs === "boolean" ? value.allowBackgroundJobs : false,
  };
}

/** Opaque external agents cannot be safely restricted capability-by-capability. */
export function allowsOpaqueAgent(policy: ProjectExecutionPolicy): boolean {
  return policy.allowScripts && policy.allowExternalNetwork && policy.allowMcp;
}
