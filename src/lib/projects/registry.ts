import { normalizeAutonomyMode, type AutonomyMode } from "../agent/autonomy.ts";

/** Normalize a display name without allowing invisible control characters. */
export function cleanProjectName(value: string): string | null {
  const name = value
    .normalize("NFKC")
    .split("")
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code > 0x1f && code !== 0x7f;
    })
    .join("")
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
