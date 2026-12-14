import { useEffect, useId, useState } from "react";
import {
  ACCENT_SWATCH,
  applyAccent,
  applyAppearance,
  readAccent,
  readDensity,
  readTheme,
  type Accent,
  type Density,
  type EditorTheme,
  type ResolvedTheme,
} from "@/lib/appearance";
import { ACCENT_CHOICES, THEME_CHOICES } from "@/lib/site-actions";

type Look = { theme: EditorTheme; accent: Accent; density: Density; drawn: ResolvedTheme };

function drawnTheme(): ResolvedTheme {
  const drawn = document.documentElement.dataset.theme;
  return drawn === "clay" || drawn === "contrast" || drawn === "light" ? drawn : "cursor";
}

function readLook(): Look {
  return { theme: readTheme(), accent: readAccent(), density: readDensity(), drawn: drawnTheme() };
}

/**
 * Theme, accent and density, each applied and kept (in this browser) as soon as it is picked: in
 * the narrow-screen menu, where the search that offers them is not in the bar, and on Settings.
 * `className` frames it for where it sits; the default is the menu's.
 */
export function AppearancePicker({
  className = "space-y-3 border-t border-border px-3 pt-3 pb-2",
}: { className?: string } = {}) {
  const id = useId();
  const [look, setLook] = useState<Look | null>(null);
  useEffect(() => setLook(readLook()), []);
  if (!look) return null;

  const pickTheme = (theme: EditorTheme) => {
    applyAppearance(theme, look.density);
    setLook(readLook());
  };
  const pickAccent = (accent: Accent) => {
    applyAccent(accent);
    setLook(readLook());
  };
  const pickDensity = (density: Density) => {
    applyAppearance(look.theme, density);
    setLook(readLook());
  };

  return (
    <div role="group" aria-label="Appearance" className={className}>
      <label className="flex items-center justify-between gap-3 text-sm text-muted">
        Theme
        <select
          value={look.theme}
          onChange={(event) => pickTheme(event.target.value as EditorTheme)}
          className="min-h-9 min-w-0 rounded-lg border border-border bg-surface px-2 text-sm text-fg"
        >
          {THEME_CHOICES.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
      <div className="space-y-1.5">
        <p id={`${id}-accent`} className="text-sm text-muted">
          Accent:{" "}
          <span className="text-fg">
            {ACCENT_CHOICES.find((choice) => choice.id === look.accent)?.label}
          </span>
        </p>
        <div role="radiogroup" aria-labelledby={`${id}-accent`} className="flex items-center gap-2">
          {ACCENT_CHOICES.map((choice) => {
            const picked = choice.id === look.accent;
            return (
              <button
                key={choice.id}
                type="button"
                role="radio"
                aria-checked={picked}
                aria-label={choice.label}
                title={choice.label}
                onClick={() => pickAccent(choice.id)}
                className={`grid size-7 shrink-0 place-items-center rounded-full border ${choice.id === "theme" ? "border-dashed border-muted" : "border-border"} ${picked ? "ring-2 ring-fg ring-offset-2 ring-offset-bg" : ""}`}
                style={
                  choice.id === "theme"
                    ? undefined
                    : { background: ACCENT_SWATCH[choice.id][look.drawn] }
                }
              >
                {/* The theme's own is often one of the others (blue in the cool theme), so it is drawn apart: a dot in a dashed ring. */}
                {choice.id === "theme" && (
                  <span
                    className="size-3.5 rounded-full"
                    style={{ background: ACCENT_SWATCH.theme[look.drawn] }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
      <div className="space-y-1.5">
        <p id={`${id}-density`} className="text-sm text-muted">
          Density
        </p>
        <div
          role="group"
          aria-labelledby={`${id}-density`}
          className="grid grid-cols-2 rounded-lg border border-border p-0.5"
        >
          {(["compact", "comfortable"] as const).map((density) => (
            <button
              key={density}
              type="button"
              aria-pressed={density === look.density}
              onClick={() => pickDensity(density)}
              className={`min-h-8 rounded-md px-2.5 text-sm ${density === look.density ? "bg-elevated text-fg" : "text-muted hover:text-fg"}`}
            >
              {density === "compact" ? "Compact" : "Comfortable"}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
