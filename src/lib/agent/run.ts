import { runAgent } from "./api";
import { PrivacyChoice } from "@/lib/security/privacy-choice";
import { receiptForProject } from "./memory-receipt";
import type { AgentImage } from "./images";
import { getBearerToken } from "@/lib/auth/client";
import { useIdeUi } from "@/lib/ui-store";
import { useWorkspace } from "@/lib/workspace/store";
import type { ModelSource } from "@/lib/billing/plans";
import type {
  AgentMode,
  ChatMessage,
  PlanEntry,
  ProposedEdit,
  RetrySend,
  ToolTrace,
} from "@/lib/workspace/types";
import type { AgentResult } from "./types";
import type { AgentStreamEvent } from "./events";
import { isBuildIntent, type AgentPhase } from "./phase";
import { formatDesignCaptures } from "@/lib/workspace/design-mode";
import { parseMentions } from "@/lib/workspace/mentions";
import {
  attachNotesToPending,
  forAgent,
  listPendingEdits,
  markReviewed,
  takesBack,
  withoutTaken,
  ownEditIds,
  selectionNow,
  withoutUnchanged,
} from "@/lib/workspace/edits";
import {
  LESSONS_PATH,
  formatObservations,
  formatUserMove,
  lessonEditForFailure,
  readStanding,
  ruleFromUser,
  ruleId,
  saveStanding,
} from "@/lib/workspace/lessons";
import { copyForFollowUp, pendingForRun } from "@/lib/workspace/copies";
import { asPersonLeft, fitEdits } from "@/lib/workspace/fit";
import { plannedFor, runIdFor } from "@/lib/workspace/board";
import { autoContextPaths } from "./auto-context";
import { compactHistory, HISTORY_KEEP, priorMessages } from "./compact";
import { decision } from "@/lib/mcp/call";
import { replyClose } from "./close";
import { isUiTask, nearestUiFiles } from "./ui-graph";
import type { WorkerRole, WorkerSpec } from "./crew";
import {
  continuationInstruction,
  continuationLabel,
  type BrowserRuns,
  type HandoffOutcome,
} from "./browser-handoff";
import { mergeEdits } from "@/lib/workspace/preview-check";
import { restoreRedacted } from "./unredact";
import { skillsForEdits, skillsOfPlan } from "./skill-checks";
import { closedPermissions, withPermission } from "@/lib/acp/permission";
import { withoutWords } from "../ask-server";
import { cutOffLine, describeSendError } from "./send-error";
import { compactFiles, RESEND_FILES } from "./wire";
import { savedBaseline } from "@/lib/workspace/sync-controller";
import { compareRuns } from "@/lib/runner/compare";
import type { Spot } from "@/lib/workspace/lessons";
import type { ScriptApproval } from "./approval-scope";

function spotFrom(
  latest: { activePath: string | null; selection: { path: string; fromLine: number } | null },
  ui: { lastCheck: { label: string; detail: string } | null; lastElement: string | null },
): Spot {
  const check = ui.lastCheck ? `${ui.lastCheck.label}: ${ui.lastCheck.detail}` : null;
  return {
    file: latest.selection?.path ?? latest.activePath,
    line: latest.selection?.fromLine ?? null,
    check: check ? check.replace(/\s+/g, " ").trim().slice(0, 180) : null,
    element: ui.lastElement,
  };
}

/** The live preview's script errors, for the agent: what the running page says is wrong. */
function runtimeFrom(errors: string[]): string | undefined {
  if (errors.length === 0) return undefined;
  const lines = errors.slice(0, 10).map((error) => `- ${error}`);
  return `The live preview (the applied files) reports these script errors:\n${lines.join("\n")}`.slice(
    0,
    4000,
  );
}

/** A failed turn keeps whatever already arrived, then says why it stopped, and offers Retry when it can. */
function keepReply(messageId: string, why: string, retry: RetrySend | undefined) {
  const partial = useWorkspace.getState().messages.find((m) => m.id === messageId)?.content ?? "";
  useWorkspace.getState().patchMessage(messageId, {
    content: partial.trim() ? `${partial}\n\n${why}` : why,
    status: undefined,
    failed: true,
    ...(retry ? { retry } : {}),
  });
}

/** Sends a failed turn's request again, exactly as it was sent. The failed reply loses its Retry. */
export function retrySend(messageId: string) {
  const state = useWorkspace.getState();
  const retry = state.messages.find((m) => m.id === messageId)?.retry;
  if (!retry || state.agentRunning) return;
  state.patchMessage(messageId, { retry: undefined });
  const { instruction, mode, source, images, ...opts } = retry;
  // An image not kept on this device (`withoutOldImages`) cannot go again.
  const kept = images?.filter((image) => image.data);
  return submitAgent(instruction, mode, source, {
    ...opts,
    ...(kept?.length ? { images: kept } : {}),
  });
}

let currentAbort: AbortController | null = null;

export function abortAgent() {
  currentAbort?.abort();
  currentAbort = null;
  useWorkspace.getState().setAgentRunning(false);
}

async function readSse(
  res: Response,
  onEvent: (event: AgentStreamEvent) => void,
  signal: AbortSignal,
) {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("No stream from Composer");
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (signal.aborted) return;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) {
      const line = chunk
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l.startsWith("data:"));
      if (!line) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;
      try {
        onEvent(JSON.parse(payload) as AgentStreamEvent);
      } catch (error) {
        if (error instanceof SyntaxError) continue;
        try {
          onEvent({
            type: "error",
            error:
              error instanceof Error
                ? error.message
                : "Composer hit a problem applying that update.",
          });
        } catch {
          // The reply already on screen stays. One bad event must not end the turn.
        }
      }
    }
  }
}

/**
 * What goes over the network for a turn: only the files changed since the
 * saved copy when this tab knows it (`compact`), else every file. The server
 * answers RESEND_FILES when it cannot use the saved copy; then send it whole.
 */
export function wirePayload<T extends { files: Array<{ path: string; content: string }> }>(
  input: T,
  compact: boolean,
): T {
  return {
    ...input,
    ...compactFiles(input.files, compact ? savedBaseline() : null),
    ...PrivacyChoice.requestField(),
  };
}

/** Inline's request: compact first, whole once if the server cannot use the saved copy. */
async function runInlineRequest(input: ReturnType<typeof agentPayload>): Promise<AgentResult> {
  const first = (await runAgent({ data: wirePayload(input, true) })) as AgentResult;
  if (first.ok || first.error !== RESEND_FILES) return first;
  return (await runAgent({ data: wirePayload(input, false) })) as AgentResult;
}

/**
 * Opens a Composer turn: the server's stream, or, for a model on the person's
 * own machine, the loop in this tab. Says why when the turn cannot start.
 */
export async function openAgentStream(
  input: ReturnType<typeof agentPayload>,
  source: ModelSource | null | undefined,
  signal: AbortSignal,
): Promise<
  | { ok: true; run: (onEvent: (event: AgentStreamEvent) => void) => Promise<void> }
  | { ok: false; error: string }
> {
  if (source === "local") {
    return {
      ok: true,
      run: async (onEvent) => {
        const { runLocalTurn } = await import("./local-run");
        await runLocalTurn(input, onEvent, signal);
      },
    };
  }
  const token = getBearerToken();
  const send = (compact: boolean) =>
    fetch("/api/agent", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      credentials: "include",
      body: JSON.stringify(wirePayload(input, compact)),
      signal,
    });
  let res = await send(true);
  if (res.status === 409) {
    const body = (await res
      .clone()
      .json()
      .catch(() => null)) as { resend?: boolean } | null;
    if (body?.resend) res = await send(false);
  }
  if (res.status === 401)
    return { ok: false, error: "Sign in to run Composer. Plans and API keys live on the account." };
  const contentType = res.headers.get("content-type") ?? "";
  if (!res.ok || !contentType.includes("text/event-stream")) {
    let message = res.status >= 500 ? withoutWords(res.status) : `Composer failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep status
    }
    return { ok: false, error: message };
  }
  return { ok: true, run: (onEvent) => readSse(res, onEvent, signal) };
}

export function agentPayload(
  instruction: string,
  mode: AgentMode,
  source?: ModelSource | null,
  agentId?: string | null,
  extra?: {
    phase?: AgentPhase;
    approvedPlan?: PlanEntry[];
    workers?: WorkerSpec[];
    role?: WorkerRole;
    pendingEdits?: ProposedEdit[];
    browserRuns?: BrowserRuns;
    /** Limit the run to one composer's copy. Omit to follow the copy on screen. */
    copyId?: string;
    /** The files the turn works on, instead of the applied files (a background run's snapshot). */
    files?: Record<string, string>;
    /** A task of its own: none of the thread's history goes with it. */
    fresh?: boolean;
    /** Images the person attached to this turn. */
    images?: AgentImage[];
    /** An in-memory, single-use grant supplied only by the approved card's next turn. */
    scriptApproval?: ScriptApproval;
    /** Nobody is watching (a background run): the agent decides instead of asking. */
    unattended?: boolean;
    /** Skills an earlier turn of this change loaded. Default: those of the turns that staged the pending edits. */
    skillsInRun?: string[];
    /** Skills the person named for this turn (`/release`), by path: added to those carried. */
    withSkills?: string[];
    /** The words the person typed (`AgentInput.typed`). Left out: the editor wrote this one. */
    typed?: string;
  },
) {
  const state = useWorkspace.getState();
  state.syncStackMemory();
  const latest = useWorkspace.getState();
  const { history, compacted } = extra?.fresh
    ? { history: [], compacted: 0 }
    : compactHistory(priorMessages(latest.messages, instruction));
  const files = extra?.files ?? latest.files;
  const captures = formatDesignCaptures(useIdeUi.getState().captures, latest.files);
  const observations =
    mode === "composer"
      ? formatObservations(
          latest.messages,
          latest.files[LESSONS_PATH] ?? "",
          listPendingEdits(latest.messages)
            .filter((edit) => edit.path === LESSONS_PATH)
            .map((edit) => edit.newText),
        )
      : "";
  const mentioned = parseMentions(instruction, latest.files);
  const focusPaths = autoContextPaths({
    activePath: latest.activePath,
    openTabs: latest.openTabs,
    recentPaths: latest.recentPaths,
    mentioned,
    extra: [
      ...listPendingEdits(latest.messages).map((e) => e.path),
      ...(isUiTask(instruction)
        ? nearestUiFiles(latest.files, instruction, latest.activePath, 3)
        : []),
    ],
  });
  // A background run brings its own. A turn in the chat takes what waits there, as it was made: an
  // edit the caller took from the screen has the change's lines where a choice is still open.
  const waiting =
    extra?.pendingEdits ??
    pendingForRun(listPendingEdits(latest.messages), extra?.copyId, latest.activeCopyId);
  const staged = fitEdits(waiting, files);
  const skillsInRun =
    extra?.skillsInRun ??
    [
      ...(extra?.withSkills ?? []),
      ...skillsForEdits(
        latest.messages,
        waiting.map((edit) => edit.id),
      ),
      ...(extra?.phase === "build" ? skillsOfPlan(latest.messages) : []),
    ].filter((path, i, all) => all.indexOf(path) === i);
  const grant = extra?.scriptApproval;
  const approvedScripts =
    grant &&
    grant.projectId === latest.projectId &&
    mode === "composer" &&
    source !== "local" &&
    !agentId &&
    !extra?.unattended &&
    !extra?.role &&
    !extra?.workers?.length
      ? [grant]
      : [];
  return {
    mode,
    instruction: [captures, observations, instruction].filter(Boolean).join("\n\n"),
    history,
    files: Object.entries(files).map(([path, content]) => ({ path, content })),
    projectId: latest.projectId ?? undefined,
    activePath: latest.activePath,
    selection: forAgent(mode === "inline" ? latest.selection : selectionNow(latest)),
    openTabs: latest.openTabs,
    recentPaths: latest.recentPaths,
    focusPaths,
    source: source ?? undefined,
    agentId: agentId ?? null,
    phase: extra?.phase,
    approvedPlan: extra?.approvedPlan,
    workers: extra?.workers,
    role: extra?.role,
    pendingEdits: asPersonLeft(staged),
    ...(skillsInRun.length ? { skillsInRun } : {}),
    debug: useIdeUi.getState().debug,
    compacted: compacted || undefined,
    browserRuns: extra?.browserRuns,
    ...(extra?.images?.length ? { images: extra.images } : {}),
    ...(extra?.unattended ? { unattended: true } : {}),
    ...(extra?.typed ? { typed: extra.typed } : {}),
    standing: readStanding().map((rule) => rule.line),
    refusals: latest.refusals,
    kept: latest.kept,
    spot: spotFrom(latest, useIdeUi.getState()),
    runtime: runtimeFrom(useIdeUi.getState().previewErrors),
    ...(approvedScripts.length ? { approvedScripts } : {}),
    userMove:
      formatUserMove({
        path: latest.selection?.path ?? latest.activePath,
        line: latest.selection?.fromLine ?? null,
        typed: staged.filter((edit) => edit.clash).map((edit) => edit.path),
        dismissed: latest.refusals.slice(-2),
        // Of the turns the agent still sees in full, with the one that starts now.
        tools: latest.messages
          .slice(-HISTORY_KEEP - 2)
          .flatMap((message) => message.mcpCalls ?? [])
          .map(decision),
      }) || undefined,
  };
}

export async function submitAgent(
  instruction: string,
  mode: AgentMode,
  source?: ModelSource | null,
  opts?: {
    agentId?: string | null;
    agentLabel?: string | null;
    phase?: AgentPhase;
    approvedPlan?: PlanEntry[];
    apiInstruction?: string;
    workers?: WorkerSpec[];
    role?: WorkerRole;
    /** The waiting edits this turn is about: it stays on their copy. It is sent them as they wait in the chat. */
    pendingEdits?: ProposedEdit[];
    /** Extra fields for the reply message (e.g. marking an automatic fix). */
    messageExtra?: Pick<ChatMessage, "autoFixed" | "browserRunsUsed">;
    /** Browser runs already made in this chain of turns (a continuation passes its count on). */
    browserRuns?: BrowserRuns;
    /** Stay on this copy. A new plan or build while another run is pending forks instead. */
    copyId?: string;
    /** Present for just the explicitly approved foreground continuation, never retries. */
    scriptApproval?: ScriptApproval;
    /** Sent by the editor itself, not typed by the person: the message says so. */
    automatic?: boolean;
    /** Images the person attached to this message (`images.ts`). */
    images?: AgentImage[];
    /** Skills the person named for this turn (`/release`), by path: loaded, and held to their checks. */
    withSkills?: string[];
    /** `instruction` is the person's own words, from Composer's box, or a fixed phrase of a button. */
    typed?: true;
  },
) {
  const trimmed = instruction.trim();
  if (!trimmed) return;
  // A rule they stated stays in this browser and is read on the next turn. It is not saved on the account.
  if (!opts?.automatic) {
    const rule = ruleFromUser(trimmed);
    if (rule) saveStanding(ruleId(rule), rule);
  }

  const state = useWorkspace.getState();
  if (state.agentRunning) return;

  // Only a send the person made is offered again; a chained follow-up carries state
  // (pending edits, a crew, a test run) that a second send would not have.
  const chained = Boolean(
    opts?.workers ||
    opts?.role ||
    opts?.pendingEdits ||
    opts?.messageExtra ||
    opts?.browserRuns ||
    opts?.copyId ||
    opts?.automatic ||
    opts?.scriptApproval,
  );
  const retry: RetrySend | undefined = chained
    ? undefined
    : {
        instruction: trimmed,
        mode,
        source,
        ...(opts?.phase ? { phase: opts.phase } : {}),
        ...(opts?.approvedPlan ? { approvedPlan: opts.approvedPlan } : {}),
        ...(opts?.apiInstruction ? { apiInstruction: opts.apiInstruction } : {}),
        ...(opts?.agentId ? { agentId: opts.agentId, agentLabel: opts.agentLabel ?? null } : {}),
        ...(opts?.images?.length ? { images: opts.images } : {}),
        ...(opts?.typed ? { typed: true as const } : {}),
      };

  const followUp = Boolean(
    opts?.automatic ||
    opts?.phase === "skip" ||
    opts?.pendingEdits ||
    opts?.role === "review" ||
    opts?.copyId,
  );
  const pendingNow = listPendingEdits(state.messages);
  let copyId = opts?.copyId;
  if (!copyId && mode !== "chat" && pendingNow.length > 0) {
    const newTask = mode === "composer" && !opts?.agentId && !followUp;
    copyId = newTask
      ? state.forkCopy((isBuildIntent(trimmed) && plannedFor(state.messages)) || trimmed)
      : copyForFollowUp(opts?.pendingEdits, pendingNow, state.activeCopyId);
  }
  const stamp = Date.now();
  // The time alone is not enough: two messages can start within one millisecond.
  const turn = `${stamp}_${crypto.randomUUID()}`;
  const userId = `u_${turn}`;
  const asstId = `a_${turn}`;
  const runId = runIdFor(useWorkspace.getState().messages, {
    id: userId,
    build: opts?.phase === "build",
    followUp,
    automatic: opts?.automatic,
    copyId,
  });
  const agentLabel = opts?.agentLabel?.trim() || "Aperture";
  const phase = opts?.phase;
  const planning = mode === "composer" && phase !== "skip" && phase !== "build";

  state.addMessage({
    id: userId,
    role: "user",
    content: trimmed,
    createdAt: stamp,
    runId,
    ...(copyId ? { copyId } : {}),
    ...(opts?.automatic ? { automatic: true } : {}),
    ...(opts?.typed ? { typed: true as const } : {}),
    ...(opts?.images?.length ? { images: opts.images } : {}),
  });
  state.addMessage({
    id: asstId,
    role: "assistant",
    content: "",
    status: opts?.agentId
      ? `ACP session/new · ${agentLabel}`
      : mode === "chat"
        ? "Analyzing your code…"
        : phase === "build"
          ? "Building…"
          : phase === "skip"
            ? "Writing…"
            : planning
              ? "Planning…"
              : "Working…",
    agentLabel,
    createdAt: stamp + 1,
    runId,
    ...(mode === "composer" && !opts?.agentId && source ? { modelSource: source } : {}),
    ...(copyId ? { copyId } : {}),
    ...opts?.messageExtra,
  });
  state.setAgentRunning(true, mode);
  // A Composer turn usually ends in a staged change, checked with real tsc. Start the
  // compiler now so its download overlaps this turn instead of following it.
  if (mode === "composer") {
    void import("@/lib/workspace/tsc")
      .then((tsc) => tsc.warmTypecheck(useWorkspace.getState().files))
      .catch(() => undefined);
  }

  const apiInstruction =
    opts?.apiInstruction ??
    (phase === "build" && opts?.approvedPlan?.length
      ? `${trimmed}\n\nApproved plan:\n${opts.approvedPlan.map((e, i) => `${i + 1}. ${e.content}`).join("\n")}`
      : trimmed);

  // Composer's own agent can hand a run to this tab; external agents run their own way.
  const browserRuns: BrowserRuns | undefined =
    mode === "composer" && !opts?.agentId && !opts?.scriptApproval
      ? (opts?.browserRuns ?? { used: 0, unsupported: [] })
      : undefined;
  const input = agentPayload(apiInstruction, mode, source, opts?.agentId, {
    phase,
    approvedPlan: opts?.approvedPlan,
    workers: opts?.workers,
    role: opts?.role,
    browserRuns,
    copyId,
    scriptApproval: opts?.scriptApproval,
    images: opts?.images,
    ...(opts?.withSkills?.length ? { withSkills: opts.withSkills } : {}),
    ...(opts?.typed ? { typed: trimmed } : {}),
  });
  // The server hides secret-looking lines from the agent, so its edits come back on that
  // copy: carry them onto the real text that was sent, or accepting one writes [redacted].
  const sentFiles = Object.fromEntries(input.files.map((file) => [file.path, file.content]));
  const named = ownEditIds(asstId, input.pendingEdits);
  /** A reply's edits as the chat keeps them: on the real text, under ids of their own, on the turn's copy. */
  const kept = (next: ProposedEdit[]) =>
    named(restoreRedacted(next, sentFiles, input.pendingEdits)).map((edit) =>
      copyId && !edit.copyId ? { ...edit, copyId } : edit,
    );

  /** The files of which this turn took back the change that waits. */
  let taken: string[] = [];
  /** What the reply changes: not what came back as it was sent, nor what it took back. */
  const own = (edits: ProposedEdit[]) => {
    const applied = useWorkspace
      .getState()
      .messages.flatMap((m) => m.edits?.filter((edit) => edit.status === "applied") ?? []);
    taken = [];
    return withoutUnchanged(edits, input.pendingEdits).flatMap((edit) => {
      if (!takesBack(edit, sentFiles)) return edit;
      const under = input.pendingEdits.find(({ path }) => path === edit.path);
      // Applied while the turn worked: taking it back is a change to the file now.
      if (under && applied.some(({ id }) => id === under.id))
        return { ...edit, oldText: under.newText };
      taken.push(edit.path);
      return [];
    });
  };
  /** Once the turn is over: until then what waits is what the person sees. */
  const takeBack = () => {
    const ids = input.pendingEdits.flatMap(({ id, path }) => (taken.includes(path) ? id : []));
    for (const patch of withoutTaken(useWorkspace.getState().messages, ids))
      useWorkspace.getState().patchMessage(patch.id, { edits: patch.edits });
  };

  if (mode === "inline") {
    try {
      const result =
        source === "local"
          ? await (await import("./local-run")).runLocalResult(input, () => undefined)
          : await runInlineRequest(input);
      if (result.figures?.length) {
        const figures = { models: result.figures, ms: Date.now() - stamp };
        useWorkspace.getState().patchMessage(asstId, { figures });
      }
      if (!result.ok) {
        useWorkspace.getState().patchMessage(asstId, { content: result.error, status: undefined });
        return;
      }
      useWorkspace.getState().patchMessage(asstId, {
        content: result.text,
        traces: result.traces,
        edits: own(kept(result.edits)),
        plan: result.plan,
        status: undefined,
        debug: result.debug,
      });
      takeBack();
    } catch (error) {
      useWorkspace.getState().patchMessage(asstId, {
        content: describeSendError(error, Boolean(retry)),
        status: undefined,
        failed: true,
        ...(retry ? { retry } : {}),
      });
    } finally {
      useWorkspace.getState().setAgentRunning(false);
    }
    return;
  }

  currentAbort?.abort();
  const abort = new AbortController();
  currentAbort = abort;
  /** Set when the reply asks this tab to run a script and report back. */
  let handoff = null as { script: string; plan: PlanEntry[] } | null;

  try {
    const opened = await openAgentStream(input, source, abort.signal);
    if (!opened.ok) {
      useWorkspace.getState().patchMessage(asstId, { content: opened.error, status: undefined });
      return;
    }

    let text = "";
    let note = "";
    /** Set by the turn's last word, "done" or "error". A stream that closes without one was cut off. */
    let ended = false;
    let traces: ToolTrace[] = [];
    let edits: ProposedEdit[] = [];
    let plan: PlanEntry[] = [];

    const onEvent = (event: AgentStreamEvent) => {
      const ws = useWorkspace.getState();
      if (event.type === "status") {
        ws.patchMessage(asstId, { status: event.text, traces, edits, plan });
        return;
      }
      if (event.type === "text") {
        text += event.delta;
        ws.patchMessage(asstId, { content: text, traces, edits, plan, status: undefined });
        return;
      }
      if (event.type === "note") {
        // Under the reply until the turn's last word, which says it too. A stopped turn has none.
        note = event.text;
        ws.patchMessage(asstId, { aside: note });
        return;
      }
      if (event.type === "plan") {
        plan = event.entries;
        ws.patchMessage(asstId, { content: text, traces, edits, plan, status: undefined });
        return;
      }
      if (event.type === "trace") {
        traces = [...traces, event.trace];
        ws.patchMessage(asstId, {
          content: text,
          traces,
          edits,
          plan,
          status: `${event.trace.name}…`,
        });
        return;
      }
      if (event.type === "figures") {
        ws.patchMessage(asstId, { figures: { models: event.models } });
        return;
      }
      if (event.type === "permission") {
        const ask = { ...event.ask, until: event.waitMs && Date.now() + event.waitMs };
        const asks = ws.messages.find((m) => m.id === asstId)?.permissions;
        ws.patchMessage(asstId, { permissions: withPermission(asks, ask) });
        return;
      }
      if (event.type === "edits") {
        edits = own(kept(event.edits));
        ws.patchMessage(asstId, { content: text, traces, edits, plan });
        const last = edits[edits.length - 1];
        if (last?.path) ws.openFile(last.path);
        return;
      }
      if (event.type === "done") {
        ended = true;
        text = event.text;
        traces = event.traces;
        edits = kept(event.edits);
        plan = event.plan ?? plan;
        const reviewOnly = Boolean(
          opts?.workers?.length && opts.workers.every((w) => w.role === "review"),
        );
        const reviewing = opts?.role === "review" || reviewOnly;
        if (reviewing) {
          if (edits.length) {
            const earlier = ws.messages.filter((m) => m.id !== asstId);
            for (const patch of attachNotesToPending(earlier, edits)) {
              ws.patchMessage(patch.id, { edits: patch.edits });
            }
          }
          const ids = (opts?.pendingEdits ?? edits).map((edit) => edit.id);
          for (const patch of markReviewed(useWorkspace.getState().messages, ids)) {
            ws.patchMessage(patch.id, { edits: patch.edits });
          }
          edits = [];
        }
        // A follow-up turn (a browser run's result, a test fix) is sent the staged edits and
        // returns them; one it left as it was is on an earlier reply.
        edits = own(edits);
        // A browser run's report turn is sent the plan it reports on; showing it again says nothing new.
        if (
          opts?.browserRuns?.used &&
          JSON.stringify(plan) === JSON.stringify(opts.approvedPlan ?? [])
        )
          plan = [];
        if (
          mode === "composer" &&
          !opts?.automatic &&
          !reviewOnly &&
          event.verify?.status === "failed" &&
          !edits.some((edit) => edit.path === LESSONS_PATH)
        ) {
          const grown = lessonEditForFailure(
            ws.files[LESSONS_PATH] ?? "",
            event.verify.detail,
            `lesson_${asstId}`,
          );
          if (grown)
            edits = [
              ...edits,
              ...(copyId
                ? [{ ...grown, status: "pending" as const, copyId }]
                : [{ ...grown, status: "pending" as const }]),
            ];
        }
        const claimed =
          mode === "composer" &&
          !event.awaitingBuild &&
          (edits.length > 0 || Boolean(event.verify));
        const memoryReceipt =
          !opts?.agentId && ws.projectId === input.projectId
            ? receiptForProject(event.memoryReceipt, input.projectId)
            : undefined;
        ws.patchMessage(asstId, {
          ...(memoryReceipt ? { memoryReceipt } : {}),
          ...(input.projectId && !reviewing && !event.browserRun && !opts?.agentId
            ? { memoryProjectId: input.projectId }
            : {}),
          content: claimed ? replyClose(text, event.verify) : text,
          traces,
          edits,
          plan,
          status: undefined,
          awaitingBuild: Boolean(event.awaitingBuild),
          debug: event.debug,
          verify: edits.length ? event.verify : undefined,
          ...(event.mcpCalls?.length ? { mcpCalls: event.mcpCalls } : {}),
          ...(event.rules?.length ? { rules: event.rules } : {}),
          ...(event.question ? { question: event.question } : {}),
          ...(event.sandboxApproval ? { sandboxApproval: event.sandboxApproval } : {}),
          ...(event.skills?.length ? { skills: event.skills } : {}),
          aside: event.aside,
        });
        const firstPending = edits.find((e) => e.status === "pending");
        if (firstPending?.path) ws.openFile(firstPending.path);
        if (event.browserRun && browserRuns) handoff = { script: event.browserRun.script, plan };
        return;
      }
      if (event.type === "error") {
        ended = true;
        const current = ws.messages.find((m) => m.id === asstId)?.content ?? text;
        const why = event.error || "Agent failed";
        // A crew, then the request itself, may report the same failure: say it once.
        const content = !current.trim()
          ? why
          : current.trim().endsWith(why)
            ? current
            : `${current}\n\n${why}`;
        ws.patchMessage(asstId, {
          content,
          traces,
          edits,
          plan,
          status: undefined,
          ...(why.includes(note) ? { aside: undefined } : {}),
        });
      }
    };
    await opened.run(onEvent);

    const latest = useWorkspace.getState().messages.find((m) => m.id === asstId);
    if (!ended && !abort.signal.aborted) {
      // The server stopped mid-turn (a time limit, a crash): say so, not a silent half answer.
      keepReply(asstId, cutOffLine(Boolean(retry)), retry);
    } else if (
      latest &&
      !latest.content &&
      traces.length === 0 &&
      (latest.plan?.length ?? 0) === 0
    ) {
      useWorkspace.getState().patchMessage(asstId, { content: "Stopped.", status: undefined });
    }
  } catch (error) {
    if (abort.signal.aborted) {
      const latest = useWorkspace.getState().messages.find((m) => m.id === asstId);
      if (latest && !latest.content) {
        useWorkspace.getState().patchMessage(asstId, { content: "Stopped.", status: undefined });
      }
      return;
    }
    keepReply(asstId, describeSendError(error, Boolean(retry)), retry);
  } finally {
    if (currentAbort === abort) currentAbort = null;
    takeBack();
    const ws = useWorkspace.getState();
    const reply = ws.messages.find((m) => m.id === asstId);
    // The agent hears nothing more from this run, so nothing is left to answer.
    if (reply?.permissions)
      ws.patchMessage(asstId, { permissions: closedPermissions(reply.permissions) });
    if (reply?.figures)
      ws.patchMessage(asstId, { figures: { ...reply.figures, ms: Date.now() - stamp } });
    ws.setAgentRunning(false);
  }

  if (handoff && browserRuns && !abort.signal.aborted) {
    await continueWithBrowserRun({
      messageId: asstId,
      script: handoff.script,
      mode,
      phase,
      source,
      approvedPlan: handoff.plan.length ? handoff.plan : opts?.approvedPlan,
      runs: browserRuns,
    });
  }
}

/**
 * Runs the script a reply asked for in this tab's browser test runner, against
 * the staged edits, then sends the output back as the next turn so the agent
 * carries on with the real result (see browser-handoff.ts).
 */
async function continueWithBrowserRun(args: {
  messageId: string;
  script: string;
  mode: AgentMode;
  phase?: AgentPhase;
  source?: ModelSource | null;
  approvedPlan?: PlanEntry[];
  runs: BrowserRuns;
}) {
  const ws = useWorkspace.getState();
  if (ws.agentRunning) return;
  const used = args.runs.used + 1;
  // This run is the reply's check: the automatic test fix must not answer it a second time.
  ws.patchMessage(args.messageId, {
    status: `Running npm run ${args.script} in your browser…`,
    autoFixed: true,
    browserRunsUsed: used,
  });
  ws.setAgentRunning(true, args.mode);
  const abort = new AbortController();
  currentAbort = abort;
  let outcome: HandoffOutcome;
  try {
    const latest = useWorkspace.getState();
    const owner = latest.messages.find((m) => m.id === args.messageId);
    const waiting = pendingForRun(
      listPendingEdits(latest.messages),
      owner?.copyId,
      latest.activeCopyId,
    );
    const files = mergeEdits(latest.files, fitEdits(waiting, latest.files));
    const { runTestsInBrowser } = await import("@/lib/runner/browser");
    outcome = await runTestsInBrowser(files, { script: args.script, signal: abort.signal });
    // No answer about the change: another turn for it would be spent on nothing.
    if (outcome.kind === "unsupported" && outcome.unloaded) throw new Error(outcome.reason);
    // A failure the edits did not cause is not theirs to fix: check the files without them.
    if (outcome.kind === "done" && !outcome.passed && !outcome.timedOut) {
      const before = await runTestsInBrowser(latest.files, {
        script: args.script,
        signal: abort.signal,
      });
      if (before.kind === "done") {
        const { preexisting, fixed } = compareRuns(outcome, before);
        outcome = { ...outcome, preexisting, fixed };
      }
    }
  } catch (error) {
    const ws = useWorkspace.getState();
    const content = ws.messages.find((m) => m.id === args.messageId)?.content ?? "";
    const why = error instanceof Error ? error.message : "unknown error";
    ws.patchMessage(args.messageId, {
      status: undefined,
      // Stopped by the person: nothing to add. Otherwise say the check did not happen.
      ...(abort.signal.aborted
        ? {}
        : { content: `${content}\n\nCould not run npm run ${args.script} in the browser: ${why}` }),
    });
    return;
  } finally {
    if (currentAbort === abort) currentAbort = null;
    useWorkspace.getState().setAgentRunning(false);
  }
  useWorkspace.getState().patchMessage(args.messageId, { status: undefined });
  await submitAgent(continuationLabel(args.script, outcome), args.mode, args.source, {
    phase: args.phase,
    approvedPlan: args.approvedPlan,
    apiInstruction: continuationInstruction(args.script, outcome),
    browserRuns: {
      used,
      unsupported:
        outcome.kind === "unsupported"
          ? [...args.runs.unsupported, args.script]
          : args.runs.unsupported,
    },
    // The chain of runs is this change's automatic check; no separate auto-fix on top of it.
    messageExtra: { autoFixed: true, browserRunsUsed: used },
    automatic: true,
    copyId: useWorkspace.getState().messages.find((m) => m.id === args.messageId)?.copyId,
  });
}
