import { z } from "zod";
import { safeRelPath, isSecretPath } from "../security/redact.ts";
import { planBuilders } from "./coordinator.ts";
import { workerLabel, type CrewSeat, type WorkerSpec } from "./crew.ts";
import { MAX_FANOUT, pathsInStep } from "./fanout.ts";
import type { PlanEntry } from "../workspace/types.ts";

const path = z
  .string()
  .min(1)
  .max(240)
  .refine((p) => safeRelPath(p) === p && !isSecretPath(p), "Choose a safe project file.");
const member = z
  .object({
    role: z.enum(["build", "review"]),
    source: z.enum(["hosted", "custom", "openai", "anthropic", "grok", "gemini", "deepseek"]),
    files: z
      .array(path)
      .min(1)
      .max(12)
      .refine((files) => new Set(files).size === files.length, "Duplicate file assignment."),
    after: path.optional(),
  })
  .strict();

export const teamDefinition = z
  .object({
    name: z.string().trim().min(1).max(60),
    members: z.array(member).min(2).max(MAX_FANOUT),
  })
  .strict()
  .superRefine(({ members }, ctx) => {
    const builders = members.filter((w) => w.role === "build");
    if (!builders.length) ctx.addIssue({ code: "custom", message: "Choose at least one builder." });
    if (members.some((w) => w.role === "review" && w.after))
      ctx.addIssue({ code: "custom", message: "Reviewers already run last." });
    const schedule = planBuilders(builders.map((w) => ({ ...w, steps: [], label: "" })));
    if (!schedule.ok) ctx.addIssue({ code: "custom", message: schedule.error });
  });
export type TeamDefinition = z.infer<typeof teamDefinition>;
export type SavedTeam = { id: string; revision: number; team: TeamDefinition };

// Whitelist the reusable parts. Instructions, plan steps and approvals belong to this turn.
export function captureTeam(name: string, workers: WorkerSpec[]): TeamDefinition {
  const result = teamDefinition.safeParse({
    name,
    members: workers.map((w) => ({
      role: w.role ?? "build",
      files: w.files,
      source: w.source,
      ...(w.after ? { after: w.after } : {}),
    })),
  });
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? "Invalid team.");
  return result.data;
}

export function restoreTeam(
  team: TeamDefinition,
  plan: PlanEntry[],
  known: string[],
  seats: CrewSeat[],
): WorkerSpec[] {
  const current = new Set(known);
  const scoped = plan.map((step) => ({ step, paths: pathsInStep(step.content, known) }));
  const owned = new Set(team.members.filter((m) => m.role === "build").flatMap((m) => m.files));
  const uncovered = scoped.flatMap((s) => s.paths).find((path) => !owned.has(path));
  if (uncovered)
    throw new Error(`This plan also needs a builder for ${uncovered}. Choose another team.`);
  return team.members.map((m) => {
    const seat = seats.find((s) => s.kind === "model" && s.source === m.source && s.ready);
    if (!seat) throw new Error(`The saved model ${m.source} is unavailable. Check model settings.`);
    const missing = m.files.find((p) => !current.has(p));
    if (missing) throw new Error(`Saved file ${missing} is missing from this project.`);
    const steps = scoped
      .filter(({ paths }) => !paths.length || paths.some((p) => m.files.includes(p)))
      .map((s) => s.step);
    if (m.role === "build" && !steps.length)
      throw new Error(`The current plan has no work for ${m.files[0]}. Choose another team.`);
    return {
      ...m,
      files: [...m.files],
      label: workerLabel(seat, m.files, m.role),
      agentId: null,
      steps: m.role === "review" ? [] : steps,
    };
  });
}
