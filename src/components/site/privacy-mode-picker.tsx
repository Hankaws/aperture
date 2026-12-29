import { useEffect, useState } from "react";
import { PrivacyModePolicy, type PrivacyMode } from "@/lib/security/privacy-mode";
import { PrivacyChoice } from "@/lib/security/privacy-choice";
import { cn } from "@/lib/utils";

const OPTIONS: Array<{ mode: PrivacyMode; name: string; line: string }> = [
  {
    mode: PrivacyModePolicy.STANDARD,
    name: "Standard",
    line: "Minimal snippets. The default.",
  },
  {
    mode: PrivacyModePolicy.ENTERPRISE,
    name: "Enterprise",
    line: "Spec-only. The model gets only what you wrote.",
  },
];

/** Picks the privacy mode for sends from this browser. */
export function PrivacyModePicker() {
  const [mode, setMode] = useState<PrivacyMode>(PrivacyModePolicy.STANDARD);
  useEffect(() => setMode(PrivacyChoice.read()), []);

  return (
    <fieldset className="mt-4 min-w-0 rounded-2xl border border-border bg-surface p-4">
      <legend className="px-1 text-sm font-medium text-fg">Privacy mode in this browser</legend>
      <div className="mt-1 grid gap-2 sm:grid-cols-2">
        {OPTIONS.map((option) => (
          <label
            key={option.mode}
            className={cn(
              "flex min-h-11 cursor-pointer gap-3 rounded-xl border p-3 text-sm",
              mode === option.mode ? "border-fg/40 bg-elevated" : "border-border",
            )}
          >
            <input
              type="radio"
              name="privacy-mode"
              value={option.mode}
              checked={mode === option.mode}
              onChange={() => {
                PrivacyChoice.write(option.mode);
                setMode(option.mode);
              }}
              className="mt-1 size-4 accent-current"
            />
            <span>
              <span className="block font-medium text-fg">{option.name}</span>
              <span className="block text-muted">{option.line}</span>
            </span>
          </label>
        ))}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-muted">
        Kept in this browser and sent with each request. A deployment started with{" "}
        <span className="text-fg">APERTURE_PRIVACY_MODE</span> set to Enterprise stays on Enterprise
        whatever is picked here.
      </p>
    </fieldset>
  );
}
