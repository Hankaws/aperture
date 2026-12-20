/**
 * Project autonomy is an execution policy, not a model prompt preference.
 * The server resolves it before starting work; high-risk capabilities remain
 * approval-gated in every mode.
 */
export const AUTONOMY_MODES = ["manual", "supervised", "autonomous"] as const;
export type AutonomyMode = (typeof AUTONOMY_MODES)[number];

export type AgentAction =
  | "edit_files"
  | "run_local_checks"
  | "background_run"
  | "external_network"
  | "mcp_write"
  | "read_secrets"
  | "deploy"
  | "delete_data";

export type ActionDecision = "allow" | "require_approval" | "deny";

export const DEFAULT_AUTONOMY_MODE: AutonomyMode = "supervised";

export function isAutonomyMode(value: unknown): value is AutonomyMode {
  return typeof value === "string" && (AUTONOMY_MODES as readonly string[]).includes(value);
}

/** Invalid or absent persisted values fail safely to supervised mode. */
export function normalizeAutonomyMode(value: unknown): AutonomyMode {
  return isAutonomyMode(value) ? value : DEFAULT_AUTONOMY_MODE;
}

/**
 * Manual mode never starts unattended work. Supervised mode can execute
 * routine coding/checking but leaves external effects to a person. Autonomous
 * mode can run background coding loops, but cannot cross the same hard
 * security boundaries without an explicit, scoped approval.
 */
export function decideAgentAction(modeValue: unknown, action: AgentAction): ActionDecision {
  const mode = normalizeAutonomyMode(modeValue);
  if (
    action === "external_network" ||
    action === "mcp_write" ||
    action === "read_secrets" ||
    action === "deploy" ||
    action === "delete_data"
  ) {
    return "require_approval";
  }
  if (action === "background_run" && mode === "manual") return "deny";
  return "allow";
}

export function canStartBackgroundRun(mode: unknown): boolean {
  return decideAgentAction(mode, "background_run") === "allow";
}
