import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AutonomyMode } from "@/lib/agent/autonomy";
import { getAutonomyMode, setAutonomyMode } from "@/lib/jobs/api";

const OPTIONS: Array<{ mode: AutonomyMode; title: string; description: string }> = [
  {
    mode: "manual",
    title: "Manual",
    description: "User-driven work; new background jobs are disabled.",
  },
  {
    mode: "supervised",
    title: "Supervised",
    description: "Background coding runs; sensitive actions need approval.",
  },
  {
    mode: "autonomous",
    title: "Autonomous",
    description: "Unattended coding runs; sensitive actions need approval.",
  },
];

export function AutonomySettings() {
  const [mode, setMode] = useState<AutonomyMode>("supervised");
  const [savedMode, setSavedMode] = useState<AutonomyMode | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void getAutonomyMode()
      .then(({ mode: saved }) => {
        if (!active) return;
        setMode(saved);
        setSavedMode(saved);
      })
      .catch((error: unknown) => {
        if (active) toast.error(error instanceof Error ? error.message : "Could not load settings");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function save() {
    setSaving(true);
    try {
      const result = await setAutonomyMode({ data: { mode } });
      setMode(result.mode);
      setSavedMode(result.mode);
      toast.success("Autonomy settings saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save settings");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4" aria-labelledby="autonomy-heading">
      <div>
        <h2 id="autonomy-heading" className="text-xl font-medium tracking-tight">
          Agent autonomy
        </h2>
        <p className="mt-1 max-w-xl text-sm text-muted">
          Choose how independently Aperture can work in this workspace.
        </p>
      </div>
      <fieldset disabled={loading || saving} className="space-y-3">
        <legend className="text-sm font-medium">Autonomy mode</legend>
        {OPTIONS.map((option) => (
          <label
            key={option.mode}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-xl border p-3",
              mode === option.mode && "border-fg bg-elevated",
            )}
          >
            <input
              type="radio"
              name="autonomy-mode"
              value={option.mode}
              checked={mode === option.mode}
              onChange={() => setMode(option.mode)}
              className="mt-1 accent-current"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{option.title}</span>
              <span className="mt-1 block text-sm text-muted">{option.description}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          onClick={() => void save()}
          disabled={loading || saving || mode === savedMode}
        >
          {saving ? "Saving…" : "Save autonomy mode"}
        </Button>
        {savedMode !== null && mode !== savedMode && (
          <span className="text-xs text-subtle">Unsaved change</span>
        )}
        {savedMode !== null && mode === savedMode && (
          <span className="text-xs text-subtle">Saved: {savedMode}</span>
        )}
      </div>
      <p className="text-xs text-muted">
        Sensitive operations still require approval. Manual disables new background jobs;
        Supervised and Autonomous currently share the same execution boundary.
      </p>
    </section>
  );
}
