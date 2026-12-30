import { validApprovalId } from "../sandbox/approval.ts";
import type { AgentFile, AgentInput } from "../agent/types.ts";
import type { WorkerSpec } from "../agent/crew.ts";
import { parseWorkerRole } from "../agent/crew.ts";
import { parseAgentPhase } from "../agent/phase.ts";
import { isAgentRef } from "../acp/kinds.ts";
import { isModelSource } from "../billing/plans.ts";
import { redactSecrets, safeRelPath } from "./redact.ts";
import {
  cleanPaths,
  MAX_AGENT_FILE_CHARS,
  MAX_ROWS_READ,
  pickAgentFileSet,
  sentFile,
} from "./agent-files.ts";
import { forAgent, shownSelection } from "../workspace/edits.ts";
import { normalizePlan } from "../workspace/plan.ts";
import { validImages } from "../agent/images.ts";
import { skillPaths } from "../workspace/skills.ts";
import type { ProposedEdit } from "../workspace/types.ts";
import { PrivacyModePolicy } from "./privacy-mode.ts";

// Under Vercel's 4.5 MB request limit, with room for JSON escaping of 2.5 MB of files.
export const MAX_AGENT_BODY = 4_000_000;
export const MAX_INSTRUCTION = 8_000;
export const MAX_HISTORY = 8;
export const MAX_HISTORY_CHARS = 4_000;
export const MAX_SELECTION_CHARS = 12_000;

export { rateLimit, withinLimit } from "./rate-limit.ts";

/**
 * The edits still waiting for Apply, which a follow-up turn works on. Each goes
 * whole or not at all, as a file does: one cut on the way in came back cut, and
 * applying it dropped the rest of the file. `left` names the files of those that
 * do not fit.
 */
function pickPendingEdits(
  raw: unknown,
  files: AgentFile[],
): { edits: ProposedEdit[]; left: string[] } {
  if (!Array.isArray(raw)) return { edits: [], left: [] };
  const known = new Set(files.map((f) => f.path));
  const edits: ProposedEdit[] = [];
  const left = new Set<string>();
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    const path = typeof rec.path === "string" ? safeRelPath(rec.path) : null;
    if (!path || typeof rec.oldText !== "string" || typeof rec.newText !== "string") continue;
    // A file the run created (a move's new path) is not in the project yet.
    if (!known.has(path) && rec.oldText !== "") continue;
    const fits =
      edits.length < MAX_ROWS_READ &&
      rec.oldText.length <= MAX_AGENT_FILE_CHARS &&
      rec.newText.length <= MAX_AGENT_FILE_CHARS;
    if (!fits) {
      left.add(path);
      continue;
    }
    const movedFrom = typeof rec.movedFrom === "string" && safeRelPath(rec.movedFrom);
    edits.push({
      id: typeof rec.id === "string" ? rec.id.slice(0, 400) : `pending_${edits.length}_${path}`,
      path,
      oldText: rec.oldText,
      newText: rec.newText,
      description: typeof rec.description === "string" ? rec.description.slice(0, 200) : path,
      status: "pending",
      ...(rec.deleted === true ? { deleted: true } : {}),
      ...(movedFrom ? { movedFrom } : {}),
      notes: Array.isArray(rec.notes)
        ? rec.notes.slice(0, 12).flatMap((note) => {
            if (!note || typeof note !== "object") return [];
            const n = note as Record<string, unknown>;
            if (typeof n.text !== "string") return [];
            return [
              {
                id: typeof n.id === "string" ? n.id.slice(0, 80) : `n_${path}`,
                excerpt: typeof n.excerpt === "string" ? n.excerpt.slice(0, 80) : "",
                type: n.type === "del" ? "del" : n.type === "eq" ? "eq" : "add",
                text: n.text.slice(0, 400),
              },
            ];
          })
        : undefined,
    });
  }
  return { edits: edits.filter((edit) => !left.has(edit.path)), left: [...left] };
}

/** Half a key does not look like one, so what is cut is hidden first. */
const hiddenThenCut = (text: string, max: number) => redactSecrets(text).slice(0, max);

export function sanitizeAgentInput(raw: unknown): AgentInput | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "Invalid request" };
  const input = raw as Record<string, unknown>;
  const mode = input.mode;
  if (mode !== "chat" && mode !== "composer" && mode !== "inline") {
    return { error: "Unknown agent mode" };
  }
  const instruction =
    typeof input.instruction === "string" ? hiddenThenCut(input.instruction, MAX_INSTRUCTION) : "";
  if (!instruction.trim()) return { error: "Empty instruction" };

  const historyIn = Array.isArray(input.history) ? input.history.slice(-MAX_HISTORY) : [];
  const history: AgentInput["history"] = [];
  for (const turn of historyIn) {
    if (!turn || typeof turn !== "object") continue;
    const row = turn as Record<string, unknown>;
    const role = row.role === "assistant" ? "assistant" : row.role === "user" ? "user" : null;
    if (!role || typeof row.content !== "string") continue;
    history.push({
      role,
      content: hiddenThenCut(row.content, MAX_HISTORY_CHARS),
      ...(role === "user" && row.typed === true ? { typed: true as const } : {}),
    });
  }

  let selection: AgentInput["selection"] = null;
  const sel = input.selection;
  if (sel && typeof sel === "object") {
    const row = sel as Record<string, unknown>;
    const path = typeof row.path === "string" ? safeRelPath(row.path) : null;
    if (path && typeof row.text === "string") {
      // Inline swaps the selected text for its rewrite: a cut selection would leave the rest behind it.
      if (mode === "inline" && row.text.length > MAX_SELECTION_CHARS) {
        return {
          error: `That selection is too long for an inline edit (over ${MAX_SELECTION_CHARS.toLocaleString("en-US")} characters). Select less, or ask in Composer.`,
        };
      }
      const picked = {
        path,
        text: row.text.slice(0, MAX_SELECTION_CHARS),
        fromLine: Math.max(1, Number(row.fromLine) || 1),
        toLine: Math.max(1, Number(row.toLine) || 1),
      };
      selection = forAgent({
        ...picked,
        text: shownSelection(sentFile(input.files, path), picked),
        ...(row.empty === true ? { empty: true } : {}),
        ...(row.cut === true || row.text.length > MAX_SELECTION_CHARS ? { cut: true } : {}),
      });
    }
  }

  const activePath =
    typeof input.activePath === "string"
      ? safeRelPath(input.activePath)
      : input.activePath === null
        ? null
        : undefined;

  const focusPaths = cleanPaths(input.focusPaths);
  const openTabs = cleanPaths(input.openTabs);
  const recentPaths = cleanPaths(input.recentPaths);
  // What the person is working on goes first, so a large project never loses it.
  const picked = pickAgentFileSet(
    input.files,
    [activePath ?? "", selection?.path ?? "", ...focusPaths, ...openTabs, ...recentPaths].filter(
      Boolean,
    ),
  );
  const { edits: pendingEdits, left: unsent } = pickPendingEdits(input.pendingEdits, picked.files);
  // Without its staged edit a file is left out too: an edit to the applied text would undo the staged one.
  const files = picked.files.filter((file) => !unsent.includes(file.path));

  let source: AgentInput["source"];
  if (input.source === null || input.source === undefined || input.source === "") {
    source = undefined;
  } else if (typeof input.source === "string" && isModelSource(input.source)) {
    source = input.source;
  } else {
    return { error: "Unknown model" };
  }

  let agentId: AgentInput["agentId"] = null;
  if (input.agentId === null || input.agentId === undefined || input.agentId === "") {
    agentId = null;
  } else if (typeof input.agentId === "string" && isAgentRef(input.agentId)) {
    agentId = input.agentId;
  } else if (typeof input.agentId === "string") {
    return { error: "Unknown agent" };
  }

  const projectId =
    typeof input.projectId === "string" && /^prj_[a-zA-Z0-9_-]{1,64}$/.test(input.projectId)
      ? input.projectId
      : undefined;
  if (input.projectId !== undefined && projectId === undefined) {
    return { error: "Invalid project." };
  }

  const phase = parseAgentPhase(input.phase);
  const approvedPlan = normalizePlan(input.approvedPlan);
  const known = new Set(files.map((f) => f.path));
  // A background job is cleaned when it is queued and again when it runs: what was left out stays so.
  const earlier = Array.isArray(input.leftOut) ? input.leftOut : [];
  const leftOut = cleanPaths([...picked.left, ...unsent, ...earlier], MAX_ROWS_READ).filter(
    (path) => !known.has(path),
  );
  const workers: WorkerSpec[] = [];
  if (Array.isArray(input.workers)) {
    for (const row of input.workers.slice(0, 3)) {
      if (!row || typeof row !== "object") continue;
      const rec = row as Record<string, unknown>;
      const paths = Array.isArray(rec.files)
        ? rec.files
            .filter((p): p is string => typeof p === "string")
            .map((p) => safeRelPath(p))
            .filter((p): p is string => typeof p === "string" && known.has(p))
            .slice(0, 12)
        : [];
      if (paths.length === 0) continue;
      const wsource =
        typeof rec.source === "string" && isModelSource(rec.source) ? rec.source : undefined;
      const label = typeof rec.label === "string" ? rec.label.slice(0, 80) : paths[0]!;
      const after = typeof rec.after === "string" ? safeRelPath(rec.after) : null;
      if (rec.after !== undefined && (!after || !known.has(after)))
        return { error: "Unknown builder dependency." };
      workers.push({
        ...(after ? { after } : {}),
        files: paths,
        steps: normalizePlan(rec.steps),
        source: wsource,
        label,
        agentId: null,
        role: parseWorkerRole(rec.role),
      });
    }
  }

  if (
    Array.isArray(input.workers) &&
    input.workers.some(
      (w) => w && typeof w === "object" && "after" in w && w.after !== undefined,
    ) &&
    workers.length !== input.workers.length
  )
    return { error: "A dependent worker is missing its project files." };
  if (workers.length === 1 && workers[0]?.after)
    return { error: "A dependent builder needs another builder." };
  const keepWorkers = workers.length >= 2 || workers.some((w) => w.role === "review");
  // Screenshots go with Composer and Ask; inline rewrites a selection and has no use for them.
  const attached = mode === "inline" ? { images: [] } : validImages(input.images);
  if ("error" in attached) return { error: attached.error };

  return {
    mode,
    instruction,
    history,
    files,
    projectId,
    activePath,
    selection,
    focusPaths: focusPaths.length ? focusPaths : undefined,
    openTabs: openTabs.length ? openTabs : undefined,
    recentPaths: recentPaths.length ? recentPaths : undefined,
    leftOut: leftOut.length ? leftOut : undefined,
    source,
    agentId,
    phase,
    approvedPlan: approvedPlan.length > 0 ? approvedPlan : undefined,
    workers: keepWorkers ? workers : undefined,
    role: parseWorkerRole(input.role) === "review" ? "review" : undefined,
    pendingEdits: pendingEdits.length ? pendingEdits : undefined,
    debug: input.debug === true,
    compacted:
      typeof input.compacted === "number" && Number.isFinite(input.compacted) && input.compacted > 0
        ? Math.min(200, Math.floor(input.compacted))
        : undefined,
    browserRuns: parseBrowserRuns(input.browserRuns),
    standing: parseStanding(input.standing),
    refusals: parseStanding(input.refusals),
    kept: parseStanding(input.kept),
    spot: parseSpot(input.spot),
    userMove: parseUserMove(input.userMove),
    // The live preview's script errors (`runtimeFrom` in run.ts): what the running app reported.
    runtime:
      typeof input.runtime === "string" && input.runtime.trim()
        ? hiddenThenCut(input.runtime, 4000)
        : undefined,
    images: attached.images.length ? attached.images : undefined,
    unattended: input.unattended === true ? true : undefined,
    privacyMode:
      PrivacyModePolicy.parse(input.privacyMode) === PrivacyModePolicy.ENTERPRISE
        ? PrivacyModePolicy.ENTERPRISE
        : undefined,
    typed:
      typeof input.typed === "string" && input.typed.trim()
        ? hiddenThenCut(input.typed, MAX_INSTRUCTION)
        : undefined,
    // The skills this change was made under, or that the person named (`/release`): their checks still run.
    skillsInRun: skillPaths(input.skillsInRun),
    // Scripts a card already allowed, and the hosts that card named. A new host is not covered.
    approvedScripts:
      mode === "composer" &&
      !agentId &&
      !keepWorkers &&
      input.unattended !== true &&
      input.role !== "review"
        ? parseApprovedScripts(input.approvedScripts)?.filter(
            (approval) => approval.projectId === (projectId ?? null),
          )
        : undefined,
  };
}

function parseStanding(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const lines: string[] = [];
  for (const row of raw) {
    if (typeof row !== "string") continue;
    const line = redactSecrets(row).replace(/\s+/g, " ").trim().slice(0, 240);
    if (line.length < 8) continue;
    if (lines.some((kept) => kept.toLowerCase() === line.toLowerCase())) continue;
    lines.push(line);
    if (lines.length >= 8) break;
  }
  return lines.length ? lines : undefined;
}

function parseUserMove(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  // A page opened before 0.56.1 says the cursor's line too. The selection has that.
  const said = raw.replace(/^(- cursor at .+?:\d+) — .*/m, "$1");
  const text = redactSecrets(said).trim().slice(0, 2000);
  return text.startsWith("What the user just did:") ? text : undefined;
}

function parseSpot(raw: unknown): AgentInput["spot"] {
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as Record<string, unknown>;
  const file =
    typeof rec.file === "string" ? rec.file.replace(/\s+/g, " ").trim().slice(0, 180) : "";
  const line =
    typeof rec.line === "number" && Number.isFinite(rec.line)
      ? Math.max(0, Math.floor(rec.line))
      : 0;
  const check =
    typeof rec.check === "string"
      ? redactSecrets(rec.check).replace(/\s+/g, " ").trim().slice(0, 180)
      : "";
  const element =
    typeof rec.element === "string" ? rec.element.replace(/\s+/g, " ").trim().slice(0, 180) : "";
  if (!file && !line && !check && !element) return undefined;
  return { file: file || null, line: line || null, check: check || null, element: element || null };
}

function parseApprovedScripts(raw: unknown): AgentInput["approvedScripts"] {
  if (!Array.isArray(raw)) return undefined;
  const out: NonNullable<AgentInput["approvedScripts"]> = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    if (typeof rec.script !== "string") continue;
    const script = rec.script.trim().slice(0, 80);
    if (!script || /\s/.test(script)) continue;
    const hosts = Array.isArray(rec.hosts)
      ? rec.hosts
          .filter((host): host is string => typeof host === "string")
          .map((host) => host.toLowerCase().slice(0, 253))
          .filter((host) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host))
          .slice(0, 8)
      : [];
    if (hosts.length === 0) continue;
    if (out.some((kept) => kept.script === script)) continue;
    const projectId =
      rec.projectId === null
        ? null
        : typeof rec.projectId === "string" && /^prj_[a-zA-Z0-9_-]{1,64}$/.test(rec.projectId)
          ? rec.projectId
          : undefined;
    if (projectId === undefined) continue;
    if (!validApprovalId(rec.approvalId)) continue;
    out.push({ script, hosts, projectId, approvalId: rec.approvalId });
    if (out.length >= 8) break;
  }
  return out.length ? out : undefined;
}

function parseBrowserRuns(raw: unknown): AgentInput["browserRuns"] {
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as Record<string, unknown>;
  const used =
    typeof rec.used === "number" && Number.isFinite(rec.used)
      ? Math.max(0, Math.floor(rec.used))
      : 0;
  const unsupported = Array.isArray(rec.unsupported)
    ? rec.unsupported
        .filter((s): s is string => typeof s === "string")
        .map((s) => s.slice(0, 80))
        .slice(0, 8)
    : [];
  return { used: Math.min(used, 100), unsupported };
}
