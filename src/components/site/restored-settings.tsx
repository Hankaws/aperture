import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { HeldProject, HeldSettings } from "@/lib/agent/restored-policy";
import { secondModelLabel } from "@/lib/agent/second-model";
import { confirmRestoredSettings, listHeldSettings } from "@/lib/projects/api";

const MODES = { manual: "Manual", supervised: "Supervised", autonomous: "Autonomous" };

function facts(project: HeldProject): Array<[string, string]> {
  const allowed = [
    project.allowScripts && "scripts",
    project.allowExternalNetwork && "external network",
    project.allowMcp && "MCP",
    project.allowBackgroundJobs && "background jobs",
  ].filter(Boolean);
  const limits = [
    project.dailyTokens !== null && `${project.dailyTokens.toLocaleString()} tokens a day`,
    project.dailyCents !== null && `$${(project.dailyCents / 100).toFixed(2)} a day`,
    project.seconds !== null && `${project.seconds} seconds a turn`,
    project.parallelJobs !== null && `${project.parallelJobs} jobs at once`,
  ].filter(Boolean);
  return [
    ["Autonomy", project.mode ? MODES[project.mode] : "Account default"],
    ["Allowed", allowed.join(", ") || "Nothing"],
    ["Budget", limits.join(", ") || "No project limit"],
    ["Second model", project.secondModel ? secondModelLabel(project.secondModel) : "None"],
  ];
}

/** Shown only after Aperture's database was restored from a backup. */
export function RestoredSettings() {
  const [held, setHeld] = useState<HeldSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    void listHeldSettings()
      .then((next) => {
        if (live) setHeld(next);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [attempt]);

  async function confirm(projectId: string | null, version: string) {
    setBusy(true);
    try {
      const result = await confirmRestoredSettings({ data: { projectId, version } });
      setHeld(result.left);
      if (result.confirmed) toast.success("Settings confirmed");
      else toast.error("These settings changed since you opened this page. Check them again.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not confirm the settings");
    } finally {
      setBusy(false);
    }
  }

  if (failed)
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-muted">
          Could not check whether any restored settings need confirming.
        </p>
        <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
          Check again
        </Button>
      </div>
    );
  if (!held || (!held.account && !held.projects.length)) return null;

  const rows = [
    ...(held.account
      ? [
          {
            id: null,
            name: "Account default",
            version: held.account.version,
            facts: [["Autonomy", MODES[held.account.mode]]] as Array<[string, string]>,
          },
        ]
      : []),
    ...held.projects.map((p) => ({ id: p.id, name: p.name, version: p.version, facts: facts(p) })),
  ];
  return (
    <section
      aria-labelledby="restored-settings-heading"
      className="space-y-4 rounded-xl border border-border bg-elevated p-4"
    >
      <div>
        <h2 id="restored-settings-heading" className="text-xl font-medium tracking-tight">
          Confirm your restored settings
        </h2>
        <p className="mt-1 max-w-xl text-sm text-muted">
          Aperture's database was restored from a backup, so changes you made after it may be
          missing. Until you confirm a project, it runs as Manual, without scripts, external
          network, MCP, background jobs or a second model. To change something, save it below, then
          confirm it here.
        </p>
      </div>
      <ul className="space-y-3">
        {rows.map((row) => (
          <li
            key={row.id ?? "account"}
            className="flex flex-wrap items-start justify-between gap-3 border-t border-border pt-3"
          >
            <div className="min-w-0 flex-1 basis-60">
              <h3 className="text-sm font-medium break-words">{row.name}</h3>
              <dl className="mt-1 space-y-0.5 text-sm text-muted">
                {row.facts.map(([label, value]) => (
                  <div key={label}>
                    <dt className="inline">{label}: </dt>
                    <dd className="inline text-fg">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <Button
              size="sm"
              disabled={busy}
              aria-label={`Confirm ${row.name}`}
              onClick={() => void confirm(row.id, row.version)}
            >
              Confirm
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
