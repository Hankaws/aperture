import { normalizeAutonomyMode, type AutonomyMode } from "@/lib/agent/autonomy";

/** Normalize a display name without allowing invisible control characters. */
export function cleanProjectName(value: string): string | null {
  const name = value
    .normalize("NFKC")
    .replace(/[\\u0000-\\u001f\\u007f]/g, "")
    .trim()
    .slice(0, 80);
  return name.length > 0 ? name : null;
}

/** Resolve a project override against the account default. */
export function effectiveProjectAutonomy(
  projectMode: unknown,
  accountMode: unknown,
): AutonomyMode {
  return normalizeAutonomyMode(projectMode ?? accountMode);
}
