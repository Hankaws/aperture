import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { listProjectTeams, saveProjectTeam, deleteProjectTeam } from "@/lib/agent/team-api";
import { captureTeam, restoreTeam, type SavedTeam } from "@/lib/agent/project-team";
import type { CrewSeat, WorkerSpec } from "@/lib/agent/crew";
import type { PlanEntry } from "@/lib/workspace/types";

export function ProjectTeams({
  projectId,
  workers,
  plan,
  files,
  seats,
  onLoad,
}: {
  projectId: string;
  workers: WorkerSpec[];
  plan: PlanEntry[];
  files: string[];
  seats: CrewSeat[];
  onLoad: (workers: WorkerSpec[]) => void;
}) {
  const [teams, setTeams] = useState<SavedTeam[]>([]);
  const [loaded, setLoaded] = useState<SavedTeam | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, reload] = useState(0);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setFailed(false);
    void listProjectTeams({ data: { projectId } })
      .then((rows) => {
        if (active) setTeams(rows);
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, revision]);

  function load(row: SavedTeam) {
    try {
      const next = restoreTeam(row.team, plan, files, seats);
      onLoad(next);
      setLoaded(row);
      setName(row.team.name);
      toast.success("Team loaded. Review assignments before confirming.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Cannot load this team.");
    }
  }

  async function save(previous: SavedTeam | null) {
    try {
      const team = captureTeam(name, workers);
      restoreTeam(team, plan, files, seats);
      setBusy(true);
      const version = previous ? { id: previous.id, revision: previous.revision } : null;
      const result = await saveProjectTeam({ data: { projectId, version, team } });
      const saved = { ...result, team };
      setLoaded(saved);
      setName(team.name);
      setTeams((rows) => [saved, ...rows.filter((r) => r.id !== saved.id)]);
      toast.success("Project team saved.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save team.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: SavedTeam) {
    if (
      !window.confirm(
        `Delete “${row.team.name}” from this project? Current assignments stay in Composer.`,
      )
    )
      return;
    setBusy(true);
    try {
      await deleteProjectTeam({
        data: { projectId, version: { id: row.id, revision: row.revision } },
      });
      setTeams((rows) => rows.filter((r) => r.id !== row.id));
      if (loaded?.id === row.id) {
        setLoaded(null);
        setName("");
      }
    } catch {
      toast.error("Could not delete this team. Reload teams and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="mt-2 rounded-lg border border-border px-2 text-xs">
      <summary className="cursor-pointer py-2 font-medium">
        Project teams {loaded ? `· ${loaded.team.name}` : `(${teams.length})`}
      </summary>
      <div className="space-y-2 pb-2">
        <p className="text-muted">
          Save roles, models, file assignments and build order. Loading uses the current plan and
          starts no work.
        </p>
        {failed && <p role="alert">Could not load teams.</p>}
        {teams.map((row) => (
          <div key={row.id} className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 flex-1 truncate" title={row.team.name}>
              {row.team.name}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              aria-label={`Load ${row.team.name}`}
              onClick={() => load(row)}
            >
              Load
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={`Delete ${row.team.name}`}
              onClick={() => void remove(row)}
            >
              Delete
            </Button>
          </div>
        ))}
        <label className="block">
          Team name
          <input
            className="mt-1 block min-h-9 w-full rounded-md border border-border bg-bg px-2 text-sm text-fg"
            maxLength={60}
            disabled={busy}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="flex flex-wrap gap-1">
          <Button
            size="sm"
            type="button"
            variant="outline"
            disabled={busy || !name.trim() || workers.length < 2}
            onClick={() => void save(null)}
          >
            Save new
          </Button>
          {loaded && (
            <Button
              size="sm"
              type="button"
              disabled={busy || !name.trim() || workers.length < 2}
              onClick={() => void save(loaded)}
            >
              Update team
            </Button>
          )}
          <Button
            size="sm"
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setLoaded(null);
              setName("");
              reload((n) => n + 1);
            }}
          >
            Reload teams
          </Button>
        </div>
      </div>
    </details>
  );
}
