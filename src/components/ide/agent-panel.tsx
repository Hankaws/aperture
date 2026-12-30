import { BackgroundMemoryReceipts, MemoryReceipt } from "./memory-receipt";
import { RunFiguresLine } from "./run-figures";
import { MemorySuggestion } from "./memory-suggestion";
import { MemoryContextPreview } from "./memory-context-preview";
import { suggestMemory } from "@/lib/agent/memory-suggestions";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  useSyncExternalStore,
  memo,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { useLatest } from "@/lib/use-keyed-async";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { ImageTray, MessageImages } from "./image-tray";
import { QuestionCard, SandboxCard } from "./question-card";
import { isSkillPath, projectSkills, skillName } from "@/lib/workspace/skills";
import { isLastReplyOfRun, repeatOf, requestOf, skillFromRun } from "@/lib/workspace/skill-draft";
import { useAttachedImages } from "./use-attached-images";
import {
  ArrowUp,
  Check,
  RotateCcw,
  FileDiff,
  FileSearch,
  FlaskConical,
  History,
  LayoutGrid,
  ListTodo,
  LoaderCircle,
  MessageSquare,
  MousePointer2,
  Play,
  ScrollText,
  Search,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Wrench,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { FirstRunGuide } from "./first-run-guide";
import { ApertureMark } from "./logo";
import { PlanCard } from "./plan-card";
import { SlashPopover } from "./slash-popover";
import { AssistChips } from "./selection-actions";
import { MentionPopover } from "./mention-popover";
import { JobsTray } from "./jobs-tray";
import { ModelPicker, type RunTarget } from "./model-picker";
import { CrewBar, WorkerConfirm } from "./crew-bar";
import { useCrew } from "./use-crew";
import { ModeMenu, PlusMenu } from "./composer-menu";
import { McpCallList } from "@/components/ide/mcp-call";
import { PermissionCard } from "@/components/ide/permission-card";
import { isWaiting } from "@/lib/acp/permission";
import { workingHere } from "@/lib/agent/at-work";
import { abortAgent, agentPayload, retrySend, submitAgent, wirePayload } from "@/lib/agent/run";
import { RESEND_FILES } from "@/lib/agent/wire";
import { sendBack } from "./send-back";
import { startBackgroundRun, startBestOf } from "@/lib/agent/background-runner";
import { BEST_OF } from "@/lib/agent/best-of";
import { BackgroundTray } from "./background-runs";
import { StandingRules, WhatGoes } from "./standing-rules";
import {
  clearStanding,
  readStanding,
  saveStanding,
  subscribeStanding,
} from "@/lib/workspace/lessons";
import { listAgents, type AgentConnection } from "@/lib/acp/api";
import { useCurrentUser, useCurrentUserState } from "@/lib/auth/use-current-user";
import { answersFromReplay, sendGate } from "@/lib/agent/own-model";
import { formatUsd, quoteRun, quoteRuns, replayQuote } from "@/lib/billing/cost";
import { RECORDED_DEMO } from "@/lib/billing/model-caption";
import { modelCaption } from "@/lib/billing/use-account";
import type { AccountSnapshot } from "@/lib/billing/api";
import { githubStatus } from "@/lib/github/api";
import { waitingToSend } from "@/lib/github/roundtrip";
import { mcpStatus } from "@/lib/mcp/api";
import { billedWorkers } from "@/lib/agent/fanout";
import { TraceLabel } from "@/lib/agent/trace-label";
import {
  modelSeats,
  offeredSeats,
  proposeReviewer,
  proposeWorkers,
  reviewerSeat,
  type WorkerSpec,
} from "@/lib/agent/crew";
import { formatDiffNotes, notesOn, reviewInstruction } from "@/lib/workspace/diff-notes";
import type { ModelSource } from "@/lib/billing/plans";
import { useAccount } from "@/lib/billing/use-account";
import { startJob } from "@/lib/jobs/api";
import { AgentNotifications } from "./agent-notifications";
import { useJobs } from "@/lib/jobs/use-jobs";
import { basename, cn, modSymbol } from "@/lib/utils";
import { DEMO_PLAIN_EXAMPLES, DEMO_WORKSPACE_NAME } from "@/lib/workspace/demo-name";
import {
  beginWebsite,
  canStartWebsite,
  startProjectIfNone,
  tryDemo,
  WEBSITE_ASK,
} from "./project-start";
import {
  activeMention,
  filterMentions,
  mentionItems,
  type MentionItem,
} from "@/lib/workspace/mentions";
import { filesFromDataTransfer, importLocalFiles } from "@/lib/workspace/from-local";
import { wordsOf } from "@/lib/ask-server";
import { DEFAULT_RULES, findRules, RULE_CANDIDATES } from "@/lib/workspace/rules";
import { formatStackBody, extractStack, mergeStackSection } from "@/lib/agent/stack";
import { editsUnderCheck, listPendingEdits } from "@/lib/workspace/edits";
import { clearChat } from "@/lib/workspace/clear-chat";
import { activeCopyOf, dropNote, openCopyIds, pendingForRun } from "@/lib/workspace/copies";
import { approvalSnapshot, parseSandboxApproval, validApprovalId } from "@/lib/sandbox/approval";
import type { ScriptApproval } from "@/lib/agent/approval-scope";
import { inOneTab } from "@/lib/workspace/one-tab";
import { flushWorkspacePersist, useWorkspace } from "@/lib/workspace/store";
import { newerStays, undoChange } from "@/lib/workspace/undo";
import { useProjectFace } from "@/lib/workspace/use-project-face";
import { useIdeUi } from "@/lib/ui-store";
import { resolveAgentTask } from "@/lib/workspace/agent-task";
import { nextAction, composerVerb } from "@/lib/workspace/next-action";
import { pressedAgain } from "@/lib/workspace/pressed-again";
import { ApplyOverride } from "@/lib/workspace/apply-override";
import type { AgentMode, AgentDebug, ChatMessage, ToolTrace } from "@/lib/workspace/types";
import type { AgentPhase } from "@/lib/agent/phase";
import { nextComposerPhase, isBuildIntent } from "@/lib/agent/phase";
import {
  activeSlash,
  expandSlash,
  filterSlash,
  parseSkillSlash,
  parseSlash,
  skillInstruction,
} from "@/lib/agent/slash";
import { autoContextPaths } from "@/lib/agent/auto-context";
import { debugInstruction } from "@/lib/agent/debug-brief";
import { LearnMore } from "@/components/ui/learn-more";

/** A recorded change the checks refuse (`list-bad-return` in replay.ts): its words must match that tape. */
/** Under a message queued while the agent is working. */
const QUEUED_NOTE = "Sends after this turn";

const HELD_DEMO = "Make listTasks return a number";

const DEMO_SUGGESTIONS = [
  DEMO_PLAIN_EXAMPLES[0],
  // The demo's bad change: the checks hold it back, so the Held back / Send back path is one click.
  HELD_DEMO,
  DEMO_PLAIN_EXAMPLES[1],
  DEMO_PLAIN_EXAMPLES[2],
  "Explain @src/store.ts",
];

const GENERIC_SUGGESTIONS = [
  "Summarize this repo",
  "Find bugs in the indexed files",
  "What does the active file do?",
  "Add a short README if one is missing",
];

/** How to open the board from the keyboard, where there is one. */
const BOARD_KEYS = <span className="pointer-coarse:hidden"> (Ctrl/Cmd+Shift+B)</span>;

export function AgentPanel({
  composerRef,
}: {
  composerRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const chatEmpty = useWorkspace((s) => s.messages.length === 0);
  const phaseHint = useWorkspace((s) => {
    const last = [...s.messages].reverse().find((m) => m.role === "assistant");
    if (last?.awaitingBuild && last.plan?.length) return "awaiting";
    if (last?.edits?.some((e) => e.status === "pending" || e.status === "applied")) return "edits";
    return "plan";
  });
  const agentRunning = useWorkspace((s) => s.agentRunning);
  const fileList = useWorkspace((s) => s.fileList);
  const activePath = useWorkspace((s) => s.activePath);
  const openTabs = useWorkspace((s) => s.openTabs);
  const recentPaths = useWorkspace((s) => s.recentPaths);
  const name = useWorkspace((s) => s.name);
  const checkpoints = useWorkspace((s) => s.checkpoints);
  const captures = useIdeUi((s) => s.captures);
  const removeCapture = useIdeUi((s) => s.removeCapture);
  const steerQueue = useIdeUi((s) => s.steerQueue);
  const nextSteer = steerQueue[0];
  const { user, isPending } = useCurrentUserState();
  const { account, setAccount, refresh, read, failed } = useAccount();
  const [draft, setDraft] = useState("");
  const draftLoaded = useRef(false);
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(DRAFT_KEY);
      if (saved) setDraft((now) => now || saved);
    } catch {
      // Storage blocked: the draft lives in this page only.
    }
    draftLoaded.current = true;
  }, []);
  const seed = useIdeUi((s) => s.composerSeed);
  useEffect(() => {
    // After the saved draft is read, so an example replaces it instead of losing the race.
    if (!seed || !draftLoaded.current) return;
    setDraft(seed);
    useIdeUi.getState().setComposerSeed(null);
    requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
  }, [seed, composerRef]);
  useEffect(() => {
    // Not before the saved draft is read, or the empty first render would erase it.
    if (!draftLoaded.current) return;
    try {
      if (draft.trim()) window.sessionStorage.setItem(DRAFT_KEY, draft.slice(0, 20_000));
      else window.sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      // Storage blocked or full: nothing to keep.
    }
  }, [draft]);
  const [mode, setMode] = useState<AgentMode>("composer");
  // One choice instead of Plan / Build / Iterate: plan first (Composer follows the turn: a plan,
  // Build it, then iterating on the staged change), or edit straight away. Remembered per browser.
  const [planFirst, setPlanFirst] = useState(true);
  const [debugMode, setDebugMode] = useState(false);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(PLAN_FIRST_KEY) === "0") setPlanFirst(false);
    } catch {
      // Storage blocked: plan first.
    }
  }, []);
  function togglePlanFirst() {
    const next = !planFirst;
    setPlanFirst(next);
    try {
      window.localStorage.setItem(PLAN_FIRST_KEY, next ? "1" : "0");
    } catch {
      // Storage blocked: it holds for this page.
    }
  }
  const phaseLock: AgentPhase | "auto" = planFirst ? "auto" : "skip";
  const [caret, setCaret] = useState(0);
  const [mentionHi, setMentionHi] = useState(0);
  const [dismissMention, setDismissMention] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [agents, setAgents] = useState<AgentConnection[]>([]);
  const [target, setTarget] = useState<RunTarget>({ kind: "model", source: "hosted" });
  /** Counts the presses on Show crew: each opens the menu that holds it. */
  const [crewAsked, setCrewAsked] = useState(0);
  /** A Best of 3 waiting for Start: the task, and what three runs cost. */
  const [bestOf, setBestOf] = useState<{ text: string; price: string } | null>(null);
  const [dropOn, setDropOn] = useState(false);
  const attachRef = useRef<HTMLInputElement>(null);
  /** Screenshots for the next message: pasted, dropped or picked (`use-attached-images.ts`). */
  const shots = useAttachedImages();

  const jobsOn = Boolean(account && (account.backgroundJobs > 0 || account.acp));
  const activeProjectId = useWorkspace((state) => state.projectId);
  const { jobs, setJobs, refresh: refreshJobs, liveCount } = useJobs(jobsOn, activeProjectId);
  useEffect(() => useIdeUi.getState().setBoardJobs(jobs), [jobs]);

  useEffect(() => {
    setMounted(true);
  }, []);

  const modelSource = account?.modelSource;
  useEffect(() => {
    if (!modelSource) return;
    setTarget((prev) =>
      prev.kind === "model" && prev.source !== modelSource
        ? { kind: "model", source: modelSource }
        : prev,
    );
  }, [modelSource]);

  useEffect(() => {
    if (!account?.acp) {
      setAgents([]);
      return;
    }
    void listAgents()
      .then(setAgents)
      .catch(() => setAgents([]));
  }, [account?.acp]);

  // With nothing open, the files in memory are the demo's: not the person's to name or to send.
  const { fresh } = useProjectFace();
  const catalog = useMemo(() => (fresh ? [] : mentionItems(fileList)), [fresh, fileList]);
  const mention = dismissMention ? null : activeMention(draft, caret);
  const mentionHits = mention ? filterMentions(catalog, mention.query) : [];
  const slash = dismissMention ? null : activeSlash(draft, caret);
  // The project's skills, offered after the commands: `/release` uses that skill. Keyed on the skill files alone.
  const skillFiles = useWorkspace((s) =>
    Object.keys(s.files)
      .filter(isSkillPath)
      .sort()
      .map((path) => `${path}\u0000${s.files[path]}`)
      .join("\u0001"),
  );
  const skills = useMemo(
    () => projectSkills(useWorkspace.getState().files),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the skill files are the key
    [skillFiles],
  );
  const slashHits = slash ? filterSlash(slash.query, skills) : [];
  const autoPaths = fresh
    ? []
    : autoContextPaths({
        activePath,
        openTabs,
        recentPaths,
        mentioned: [],
      });
  const rulesPath = RULE_CANDIDATES.find((path) => fileList.includes(path)) ?? null;
  const signedOut = mounted && !isPending && !user;
  const suggestions = name === DEMO_WORKSPACE_NAME ? DEMO_SUGGESTIONS : GENERIC_SUGGESTIONS;
  const source = target.kind === "model" ? target.source : (account?.modelSource ?? "hosted");
  const replay = useIdeUi((s) => answersFromReplay(s.aiMode, s.aiAccount, source));
  // Recorded runs cost nothing, so on a replay deployment a signed-out visitor can send too.
  const canSend = Boolean(user) || replay;
  const opening = useWorkspace((s) => s.syncState === "idle") && fresh;
  const gate = useIdeUi((s) =>
    sendGate({
      mode: s.aiModeKnown ? s.aiMode : null,
      sessionPending: isPending,
      signedIn: Boolean(user),
      account: read,
      opening,
    }),
  );
  /** Why the gate says "retry". */
  const noAccount =
    failed === "signed-out"
      ? "You are signed out. Reload the page and sign in again."
      : "Your account could not be read.";
  /** Sent before the gate was open: it goes out once it is, with what the box holds by then. */
  const [held, setHeld] = useState<{
    text: string;
    typed: boolean;
    background: boolean;
    phase?: AgentPhase;
  } | null>(null);
  const quote = replay ? replayQuote(quoteRun(account, source)) : quoteRun(account, source);
  const blocked = target.kind === "model" && quote.blocked;
  const acpBlocked = target.kind === "acp" && target.remote === false && quote.blocked;

  useEffect(() => {
    setMentionHi(0);
  }, [mention?.query, mention?.start, slash?.query]);

  function syncCaret(el: HTMLTextAreaElement) {
    setCaret(el.selectionStart ?? el.value.length);
  }

  function insertMention(item: MentionItem) {
    if (!mention) return;
    const insert = `@${item.path} `;
    const next = draft.slice(0, mention.start) + insert + draft.slice(caret);
    const nextCaret = mention.start + insert.length;
    setDraft(next);
    setDismissMention(false);
    requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCaret, nextCaret);
      setCaret(nextCaret);
    });
  }

  function insertContextPaths(paths: string[]) {
    if (paths.length === 0) return;
    const el = composerRef.current;
    const pos = el?.selectionStart ?? draft.length;
    const token = paths.map((path) => `@${path}`).join(" ");
    const left = draft.slice(0, pos);
    const right = draft.slice(pos);
    const padL = left && !/\s$/.test(left) ? " " : "";
    const insert = `${padL}${token} `;
    const next = left + insert + right;
    const nextCaret = left.length + insert.length;
    setDraft(next);
    setCaret(nextCaret);
    requestAnimationFrame(() => {
      const box = composerRef.current;
      if (!box) return;
      box.focus();
      box.setSelectionRange(nextCaret, nextCaret);
    });
  }

  async function attachFiles(all: File[]) {
    // Images go with the next message for the model to look at; text files become project files.
    const pictures = all.filter((file) => file.type.startsWith("image/"));
    if (pictures.length) void shots.add(pictures);
    const list = all.filter((file) => !file.type.startsWith("image/"));
    if (list.length === 0) return;
    try {
      const result = await importLocalFiles(list, "attach");
      const paths = Object.keys(result.files);
      if (paths.length === 0) {
        toast.error("No text files in that drop. Images and binaries are skipped.");
        return;
      }
      startProjectIfNone(replay, result.files);
      for (const [path, content] of Object.entries(result.files)) {
        const current = useWorkspace.getState();
        if (current.files[path] === undefined) current.createFile(path, content);
        else if (current.files[path] !== content) current.writeFile(path, content);
      }
      insertContextPaths(paths);
      toast.success(`Attached ${paths.length === 1 ? paths[0] : `${paths.length} files`} with @`);
    } catch (error) {
      toast.error(wordsOf(error, "Could not attach files"));
    }
  }

  async function openContextPicker() {
    const el = composerRef.current;
    const pos = el?.selectionStart ?? draft.length;
    const left = draft.slice(0, pos);
    const at = left.lastIndexOf("@");
    const typing = at >= 0 && !/[\s\n]/.test(left.slice(at + 1));
    if (typing) {
      setDismissMention(false);
      setCaret(pos);
      el?.focus();
      return;
    }
    const insert = left.length === 0 || /\s$/.test(left) ? "@" : " @";
    const next = left + insert + draft.slice(pos);
    const nextCaret = left.length + insert.length;
    setDraft(next);
    setCaret(nextCaret);
    setDismissMention(false);
    requestAnimationFrame(() => {
      const box = composerRef.current;
      if (!box) return;
      box.focus();
      box.setSelectionRange(nextCaret, nextCaret);
    });
  }

  async function queueBackground(text: string) {
    if (!account) return;
    // Composer's own model runs in this tab, for every plan; an external agent runs on the server.
    if (target.kind === "model") {
      const why = startBackgroundRun(text, source);
      if (why) toast.error(why);
      else
        toast.success("Running in the background", {
          description: <>It shows on the agent board{BOARD_KEYS} when it is ready.</>,
        });
      return;
    }
    if (account.backgroundJobs <= 0) {
      toast.error("Background jobs are not on this plan. Composer in the panel still runs.");
      return;
    }
    if (target.kind === "acp" && !account.acp) {
      toast.error("External agents are not on this plan.");
      return;
    }
    const payload = agentPayload(
      text,
      mode === "inline" ? "composer" : mode,
      source,
      target.kind === "acp" ? target.id : null,
      { phase: "skip", typed: text },
    );
    try {
      const agentId = target.kind === "acp" ? target.id : null;
      // Only what changed since the saved copy, then everything if the server cannot use it.
      const job = await startJob({ data: { ...wirePayload(payload, true), agentId } }).catch(
        (error: unknown) => {
          if (error instanceof Error && error.message === RESEND_FILES) {
            return startJob({ data: { ...wirePayload(payload, false), agentId } });
          }
          throw error;
        },
      );
      setJobs([job, ...jobs.filter((j) => j.id !== job.id)]);
      void refreshJobs();
      toast.success("Queued in the background");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not queue");
    }
  }

  /** Best of 3 shows its price first: three runs cost three times one. */
  function askBestOf() {
    const text = draft.trim();
    if (!text) {
      toast.error("Type the task first, then pick Best of 3.");
      return;
    }
    const three = replay
      ? replayQuote(quoteRuns(account, source, BEST_OF))
      : quoteRuns(account, source, BEST_OF);
    if (three.blocked) {
      toast.error(three.blockReason ?? "Best of 3 cannot run on this model now.");
      return;
    }
    const one = replay ? replayQuote(quoteRun(account, source)) : quoteRun(account, source);
    setBestOf({
      text,
      price:
        three.cents > 0
          ? `${three.label}: ${BEST_OF} × ~${formatUsd(one.cents)}`
          : `${one.label} · ${one.sub}, ${BEST_OF} times`,
    });
  }

  function startBest() {
    if (!bestOf) return;
    startProjectIfNone(replay);
    const why = startBestOf(bestOf.text, source);
    setBestOf(null);
    if (why) {
      toast.error(why);
      return;
    }
    setDraft("");
    setDismissMention(false);
    toast.success("Best of 3 started", {
      description: (
        <>
          Three attempts in the background. The agent board{BOARD_KEYS} ranks them when all are in.
        </>
      ),
    });
  }

  async function send(text: string, background = false, phase?: AgentPhase) {
    const captures = useIdeUi.getState().captures;
    const images = shots.images;
    const trimmed =
      text.trim() ||
      (captures.length > 0 ? "Revise the captured element. Keep the rest of the page." : "") ||
      (images.length > 0 ? "Look at the attached image." : "");
    if (!trimmed || shots.busy) return;
    if (gate !== "open") {
      setHeld({ text, typed: text === draft, background, phase });
      if (gate === "retry") void refresh();
      return;
    }
    if (!canSend) return;
    if (images.length > 0 && (background || agentRunning || target.kind === "acp")) {
      toast.error(
        target.kind === "acp"
          ? "External agents do not take images here. Pick an Aperture model, or remove the images."
          : background
            ? "Images go with a normal send, not a background run."
            : "Images go with your next message, once this run finishes.",
      );
      return;
    }
    // A background run does not wait for the turn on screen: that is the point of it.
    if (background) {
      if (blocked || acpBlocked) return;
      startProjectIfNone(replay);
      const parsed = parseSlash(trimmed);
      const ws = useWorkspace.getState();
      const slashRun = parsed
        ? expandSlash(parsed.name, parsed.rest, {
            activePath: ws.activePath,
            selection: ws.selection,
            pending: listPendingEdits(ws.messages),
          })
        : null;
      const skillUse = parsed ? null : parseSkillSlash(trimmed, projectSkills(ws.files));
      setDraft("");
      setDismissMention(false);
      await queueBackground(
        slashRun?.instruction ??
          (skillUse ? skillInstruction(skillUse.skill, skillUse.rest) : trimmed),
      );
      useIdeUi.getState().clearCaptures();
      return;
    }
    if (agentRunning) {
      useIdeUi.getState().enqueueSteer(trimmed);
      setDraft("");
      setDismissMention(false);
      return;
    }
    if (target.kind === "acp" && !account?.acp) {
      toast.error("ACP sessions are not on this plan.");
      return;
    }
    if (blocked || acpBlocked) return;
    startProjectIfNone(replay);
    setDraft("");
    setDismissMention(false);
    shots.clear();
    const parsed = parseSlash(trimmed);
    const ws = useWorkspace.getState();
    const slashRun = parsed
      ? expandSlash(parsed.name, parsed.rest, {
          activePath: ws.activePath,
          selection: ws.selection,
          pending: listPendingEdits(ws.messages),
        })
      : null;
    // `/release …`: the skill is loaded for this turn, and its checks hold the change.
    const skillUse = parsed ? null : parseSkillSlash(trimmed, projectSkills(ws.files));
    const resolved = slashRun
      ? { phase: slashRun.phase, approvedPlan: undefined }
      : mode === "composer"
        ? nextComposerPhase(
            ws.messages,
            trimmed,
            phase ?? (phaseLock === "auto" ? undefined : phaseLock),
          )
        : { phase: undefined as AgentPhase | undefined, approvedPlan: undefined };
    await submitAgent(trimmed, slashRun?.mode ?? (mode === "inline" ? "composer" : mode), source, {
      agentId: target.kind === "acp" ? target.id : null,
      agentLabel: target.kind === "acp" ? target.name : "Aperture",
      phase: debugMode && !slashRun ? "skip" : resolved.phase,
      approvedPlan: resolved.approvedPlan,
      apiInstruction:
        slashRun?.instruction ??
        (skillUse
          ? skillInstruction(skillUse.skill, skillUse.rest)
          : debugMode
            ? debugInstruction(trimmed)
            : undefined),
      ...(skillUse ? { withSkills: [skillUse.skill.path] } : {}),
      typed: true,
      ...(images.length ? { images } : {}),
    });
    useIdeUi.getState().clearCaptures();
    void refresh();
  }

  /**
   * The button just pressed (a suggestion, Build it) goes away once it has done its job, and focus with it,
   * back to the top of the page: a keyboard then needs some eighty Tabs to get back. Focus moves to Composer's
   * box first, which stays. Not on a touch screen, where focusing the box would open the keyboard.
   */
  function keepFocusInComposer() {
    const pressed = document.activeElement;
    if (pressed instanceof HTMLButtonElement && !window.matchMedia("(pointer: coarse)").matches)
      composerRef.current?.focus({ preventScroll: true });
  }

  async function buildPlan(message: ChatMessage, workers?: WorkerSpec[]) {
    if (agentRunning || !canSend || !message.plan?.length) return;
    keepFocusInComposer();
    // Pressed in two tabs at once, it is one run: a run can cost money.
    await inOneTab(`aperture-build-${message.id}`, async () => {
      // Takes in what another tab saved, so that a plan already being built there is known here.
      flushWorkspacePersist();
      const plan = useWorkspace.getState().messages.find((row) => row.id === message.id);
      if (!plan?.awaitingBuild) return;
      useWorkspace.getState().patchMessage(message.id, { awaitingBuild: false });
      flushWorkspacePersist();
      await submitAgent("Build it.", "composer", workers?.[0]?.source ?? source, {
        agentId: workers?.length ? null : target.kind === "acp" ? target.id : null,
        agentLabel: message.agentLabel || (target.kind === "acp" ? target.name : "Aperture"),
        phase: "build",
        approvedPlan: message.plan,
        typed: true,
        workers,
      });
    });
    void refresh();
  }

  async function sendNotes(edits: ChatMessage["edits"]) {
    const body = formatDiffNotes(edits ?? []);
    if (!body || agentRunning || !canSend) return;
    if (blocked || acpBlocked) return;
    await submitAgent(body, "composer", source, {
      agentId: target.kind === "acp" ? target.id : null,
      agentLabel: target.kind === "acp" ? target.name : "Aperture",
      phase: "skip",
    });
    void refresh();
  }

  function insertSlash(item: { name: string }) {
    const next = `/${item.name} `;
    setDraft(next);
    setDismissMention(false);
    requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.length, next.length);
      setCaret(next.length);
    });
  }

  function dismissSuggestions() {
    setDismissMention(true);
    composerRef.current?.focus({ preventScroll: true });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Let the input method handle candidate selection and confirmation, including
    // the final keydown on browsers that end composition before Enter.
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (slashHits.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionHi((i) => (i + 1) % slashHits.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionHi((i) => (i - 1 + slashHits.length) % slashHits.length);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const item = slashHits[mentionHi] ?? slashHits[0];
        if (item) insertSlash(item);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        dismissSuggestions();
        return;
      }
    }
    if (mentionHits.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionHi((i) => (i + 1) % mentionHits.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionHi((i) => (i - 1 + mentionHits.length) % mentionHits.length);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const item = mentionHits[mentionHi] ?? mentionHits[0];
        if (item) insertMention(item);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        dismissSuggestions();
        return;
      }
    }
    if (e.key === "Enter" && e.shiftKey && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (!sendBlocked) void send(draft, true);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send(draft);
    }
  }

  function openRules() {
    const ws = useWorkspace.getState();
    const existing = findRules(ws.files);
    if (existing) {
      ws.openFile(existing.path);
    } else {
      ws.createFile(
        ".aperture.md",
        mergeStackSection(DEFAULT_RULES, formatStackBody(extractStack(ws.files, ws.name))),
      );
    }
    useIdeUi.getState().setMobilePane("editor");
  }

  const sendBlocked =
    (!draft.trim() && captures.length === 0 && shots.images.length === 0) ||
    shots.busy ||
    (gate === "open" && (!canSend || blocked || acpBlocked));
  const autoPhase: AgentPhase =
    phaseHint === "awaiting" && isBuildIntent(draft)
      ? "build"
      : phaseHint === "edits"
        ? "skip"
        : "plan";
  const sendPhase: AgentPhase =
    mode === "composer" ? (phaseLock === "auto" ? autoPhase : phaseLock) : "plan";
  const sendLabel =
    mode === "chat"
      ? "Ask"
      : sendPhase === "build"
        ? "Build"
        : sendPhase === "skip"
          ? "Iterate"
          : "Plan";
  // One next move. An empty box takes Build it, Send back, or Apply. Typed text still sends.
  const confirmRef = useRef<HTMLButtonElement>(null);
  const move = useComposerMove(account, source, fileList);
  const boxEmpty = !draft.trim() && captures.length === 0 && shots.images.length === 0;
  const verbKind = composerVerb(move.hint.kind, boxEmpty && mode !== "chat", move.hint.altKind);
  const verbLabel =
    verbKind === "apply" && move.hint.kind === "reviewer"
      ? move.hint.altCta === "Keep now"
        ? "Keep now"
        : "Apply"
      : move.hint.cta;
  const verbDisabled =
    isPending ||
    shots.busy ||
    (verbKind === "build" && (!canSend || blocked || acpBlocked || !move.awaitingMsg));

  function runVerb() {
    if (!verbKind || pressedAgain()) return;
    if (verbKind === "build" && move.awaitingMsg) {
      if (confirmRef.current?.dataset.teamActive === "yes") confirmRef.current.click();
      else void buildPlan(move.awaitingMsg);
      return;
    }
    keepFocusInComposer();
    if (verbKind === "fix") {
      sendBack(source);
      return;
    }
    if (verbKind === "apply") useWorkspace.getState().applyAllPending();
  }

  const sendRef = useLatest(send);
  const draftRef = useLatest(draft);
  // The model of the account is the choice here one render after the account itself.
  const settled = target.kind !== "model" || !account || target.source === account.modelSource;
  useEffect(() => {
    if (!held || gate === "wait" || !settled) return;
    setHeld(null);
    if (gate === "retry") {
      toast.error(`Nothing was sent. ${noAccount}`);
      return;
    }
    void sendRef.current(held.typed ? draftRef.current : held.text, held.background, held.phase);
  }, [held, gate, settled, noAccount, sendRef, draftRef]);
  useEffect(() => {
    if (agentRunning || !canSend) return;
    const next = useIdeUi.getState().steerQueue[0];
    if (!next) return;
    useIdeUi.getState().shiftSteer();
    void sendRef.current(next);
  }, [agentRunning, canSend, nextSteer, sendRef]);

  // "Have Composer do it", from the summoned bot: sent as if typed here, so Composer
  // plans or edits as it would, checks the change, and nothing lands before Apply.
  const handoff = useIdeUi((s) => s.composerHandoff);
  useEffect(() => {
    if (!handoff || gate === "wait") return;
    if (mode !== "composer") {
      setMode("composer");
      return;
    }
    useIdeUi.getState().handToComposer(null);
    if (!canSend || blocked || acpBlocked) {
      // It cannot run yet (signed out, or the plan says no): it waits in the box, where the reason shows,
      // and the bot says why in its own panel.
      setDraft(handoff);
      useIdeUi.setState({
        handoffBlocked: !canSend
          ? "Sign in to run Composer. The change waits in its box."
          : `${quote.blockReason ?? (gate === "retry" ? noAccount : "Composer cannot run on this plan right now.")} The change waits in its box.`,
      });
      return;
    }
    // What the person had typed stays in the box. The bot already worked out what to do,
    // so Composer edits straight away instead of planning again; Apply is still the person's.
    const typed = draftRef.current;
    void sendRef.current(handoff, false, "skip").then(() => {
      if (typed.trim()) setDraft((now) => now || typed);
    });
  }, [
    handoff,
    gate,
    noAccount,
    mode,
    canSend,
    blocked,
    acpBlocked,
    quote.blockReason,
    sendRef,
    draftRef,
  ]);

  return (
    // Four rows: tabs, notices and plan chrome, the thread (the only part that scrolls), composer.
    <div className="ide-stack bg-surface [grid-template-rows:auto_auto_minmax(0,1fr)_auto]">
      <div className="flex h-8 items-center gap-1.5 border-b border-border px-2">
        {/* Ask, Plan or Edit is chosen in the box, as Grok's (`composer-menu.tsx`). */}
        <p className="flex items-center gap-1.5 px-1 text-xs font-medium text-muted">
          <Sparkles className="size-3" aria-hidden />
          Composer
        </p>
        <div className="ml-auto flex items-center">
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7"
            title={rulesPath ? `Open ${rulesPath}` : "Create project rules"}
            aria-label={rulesPath ? `Open ${rulesPath}` : "Create project rules"}
            onClick={openRules}
          >
            <ScrollText className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7"
            title="Agent board"
            aria-label="Agent board"
            onClick={() => useIdeUi.getState().setBoardOpen(true)}
          >
            <LayoutGrid className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7"
            title="File history"
            aria-label="File history"
            onClick={() => useIdeUi.getState().setHistoryOpen(true)}
          >
            <History className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7"
            title="Clear chat"
            aria-label="Clear chat"
            onClick={clearChat}
            disabled={chatEmpty}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* One row for both: a fifth would push the thread out of the row that scrolls. */}
      <div className="min-w-0">
        <AgentNotifications
          key={activeProjectId ?? "local"}
          projectId={activeProjectId}
          enabled={Boolean(account)}
          jobs={jobs}
          refresh={refreshJobs}
          running={agentRunning}
        />
        <PlanChrome
          confirmRef={confirmRef}
          actDisabled={agentRunning || !canSend}
          account={account}
          source={source}
          fileList={fileList}
          canRun={canSend && !agentRunning}
          onShowCrew={() => setCrewAsked((n) => n + 1)}
          onBuild={buildPlan}
          onSendNotes={sendNotes}
          onFocus={() => composerRef.current?.focus()}
        />
      </div>
      <MessageList
        planFirst={planFirst}
        running={agentRunning}
        quoteLabel={quote.label}
        account={account}
        source={source}
        fileList={fileList}
        suggestions={suggestions}
        onPick={(text) => {
          keepFocusInComposer();
          setDraft(text);
          if (gate !== "open" || (canSend && !blocked && !acpBlocked)) void send(text);
        }}
        onMakeWebsite={() => {
          if (!canStartWebsite(replay)) return;
          if (!(canSend && !blocked && !acpBlocked)) {
            useIdeUi.getState().setComposerSeed(WEBSITE_ASK);
            return;
          }
          beginWebsite();
          void send(WEBSITE_ASK);
        }}
        onTryDemo={() => tryDemo()}
        onSendNotes={sendNotes}
        onAnswer={(text, grant, copyId) => {
          if (!grant) {
            if (canSend && !blocked && !acpBlocked) void send(text);
            return;
          }
          if (
            !canSend ||
            blocked ||
            acpBlocked ||
            target.kind !== "model" ||
            source === "local" ||
            useWorkspace.getState().agentRunning ||
            useWorkspace.getState().projectId !== grant.projectId
          ) {
            toast.error("Select a hosted Aperture model and review the approval card again.");
            return;
          }
          void submitAgent(text, "composer", source, {
            phase: "skip",
            copyId,
            scriptApproval: grant,
          }).then(() => refresh());
        }}
      />

      <div>
        {replay && name === DEMO_WORKSPACE_NAME && checkpoints.length > 0 && <DemoNext />}
        {checkpoints.length > 0 && (
          <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
            <p className="min-w-0 truncate text-xs text-muted">
              Last run: {checkpoints[checkpoints.length - 1]!.label}
            </p>
            <div className="flex gap-1">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => useIdeUi.getState().setHistoryOpen(true)}
              >
                <History className="size-3.5" />
                History
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => undoChange(checkpoints.at(-1)?.id)}
              >
                <Undo2 className="size-3.5" />
                Undo last
              </Button>
            </div>
          </div>
        )}

        <BackgroundTray />

        {account && jobsOn && (
          <JobsTray
            jobs={jobs}
            cap={Math.max(1, account.backgroundJobs)}
            liveCount={liveCount}
            acp={account.acp}
            onJobs={(next) => {
              if (useWorkspace.getState().projectId === activeProjectId) setJobs(next);
            }}
          />
        )}

        <div
          className="border-t border-border p-2.5"
          data-composer-pill
          data-verb={verbKind ?? "off"}
        >
          {verbKind && (
            <p
              data-composer-verdict
              className={cn(
                "mb-1.5 hidden px-1 text-[12px] leading-snug font-medium line-clamp-2",
                move.hint.tone === "ok" && "text-ok",
                move.hint.tone === "danger" && "text-danger",
                !move.hint.tone && "text-muted",
              )}
            >
              {move.hint.title}
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(draft);
            }}
          >
            <SlashPopover
              items={slashHits}
              active={mentionHi}
              onPick={insertSlash}
              onDismiss={dismissSuggestions}
            />
            <MentionPopover
              items={mentionHits}
              active={mentionHi}
              onPick={insertMention}
              onDismiss={dismissSuggestions}
            />
            <p className="sr-only" role="status" aria-live="polite">
              {steerQueue.length > 0
                ? `${steerQueue.length} ${steerQueue.length === 1 ? "message" : "messages"} queued. ${QUEUED_NOTE}.`
                : ""}
            </p>
            {steerQueue.length > 0 && (
              <div className="mb-2">
                <p className="mb-1 text-xs text-subtle">{QUEUED_NOTE}</p>
                <ul className="flex flex-wrap gap-1.5">
                  {steerQueue.map((item, i) => (
                    <li key={`${i}-${item.slice(0, 24)}`}>
                      <button
                        type="button"
                        className="flex max-w-full items-center gap-1.5 rounded-md border border-border bg-elevated px-2 py-1 text-xs text-fg"
                        onClick={() => useIdeUi.getState().dropSteer(i)}
                        title="Remove this queued message"
                        aria-label={`Remove queued message: ${item}`}
                      >
                        <span className="max-w-48 truncate">{item}</span>
                        <X className="size-3 text-subtle" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {captures.length > 0 && (
              <ul className="mb-2 flex flex-wrap gap-1.5">
                {captures.map((cap) => (
                  <li key={cap.id}>
                    <button
                      type="button"
                      className="flex items-center gap-1.5 rounded-md border border-border bg-elevated px-2 py-1 text-xs text-fg"
                      onClick={() => removeCapture(cap.id)}
                      title="Remove capture"
                    >
                      {cap.screenshot ? (
                        <img
                          src={cap.screenshot}
                          alt=""
                          className="size-5 rounded-sm object-cover"
                        />
                      ) : (
                        <MousePointer2 className="size-3 text-accent" />
                      )}
                      <span className="max-w-28 truncate font-mono">
                        {cap.note || cap.selector}
                      </span>
                      <X className="size-3 text-subtle" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {bestOf && (
              <div
                role="group"
                aria-label="Start Best of 3"
                className="mb-2 rounded-xl border border-border bg-elevated px-3 py-2 text-xs"
                data-best-of-confirm
              >
                <p className="text-fg">
                  Best of {BEST_OF}: {BEST_OF} attempts at this in the background, each checked. The
                  board ranks them by what the checks found.
                </p>
                <p className="mt-0.5 text-muted">{bestOf.price}</p>
                <div className="mt-2 flex gap-1.5">
                  <Button size="sm" className="h-7 px-2.5 text-xs" onClick={startBest}>
                    Start
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setBestOf(null)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
            {account && <ConnectedRow model={replay ? RECORDED_DEMO : modelCaption(account)} />}
            <div
              data-drop="composer"
              className={cn(
                "composer-rim relative rounded-2xl p-px",
                agentRunning && "is-live",
                dropOn && "is-live",
              )}
              onDragEnter={(e) => {
                if (!e.dataTransfer.types.includes("Files")) return;
                e.preventDefault();
                e.stopPropagation();
                setDropOn(true);
              }}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes("Files")) return;
                e.preventDefault();
                e.stopPropagation();
                setDropOn(true);
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                setDropOn(false);
              }}
              onDrop={(e) => {
                if (!e.dataTransfer?.files.length && !e.dataTransfer?.items.length) return;
                e.preventDefault();
                e.stopPropagation();
                setDropOn(false);
                void filesFromDataTransfer(e.dataTransfer).then((list) => attachFiles(list));
              }}
            >
              {dropOn && (
                <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-[15px] bg-list-drop/80">
                  <p className="text-sm font-medium text-fg">
                    Drop files or screenshots for Composer
                  </p>
                </div>
              )}
              <div className="rounded-[15px] bg-bg">
                <ImageTray
                  images={shots.images}
                  busy={shots.busy}
                  onRemove={shots.remove}
                  onCancel={shots.cancelPending}
                />
                <textarea
                  ref={composerRef}
                  value={draft}
                  suppressHydrationWarning
                  onPaste={(e) => {
                    // A pasted screenshot goes with the message; pasted text is left to the box.
                    const pictures = Array.from(e.clipboardData.files).filter((file) =>
                      file.type.startsWith("image/"),
                    );
                    if (pictures.length === 0) return;
                    e.preventDefault();
                    void shots.add(pictures);
                  }}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    setDismissMention(false);
                    syncCaret(e.target);
                  }}
                  onKeyUp={(e) => syncCaret(e.currentTarget)}
                  onClick={(e) => syncCaret(e.currentTarget)}
                  onKeyDown={onKeyDown}
                  placeholder={
                    agentRunning
                      ? "Steer this run — Enter queues it, and it sends after this turn"
                      : debugMode
                        ? "Describe the bug. Composer names the cause, then the smallest fix."
                        : mode === "chat"
                          ? "Ask about the repo. Use @ for context."
                          : sendPhase === "skip"
                            ? "Describe the change. Use @ for context — Composer edits straight away."
                            : sendPhase === "build"
                              ? "Describe the change. Use @ for context — Build edits straight away."
                              : "Describe the change. Use @ for context — Composer plans first."
                  }
                  rows={2}
                  className="min-h-12 w-full resize-none rounded-[15px] border-0 bg-bg px-3 pt-2.5 pb-1 text-sm leading-snug text-fg placeholder:text-subtle focus-visible:outline-none"
                />
                <div className="flex items-center gap-1.5 px-1.5 pb-1.5 pointer-coarse:gap-1 pointer-coarse:px-1">
                  <PlusMenu
                    onContext={openContextPicker}
                    onAttach={() => attachRef.current?.click()}
                    onBackground={
                      !signedOut &&
                      account &&
                      (target.kind === "model" || account.backgroundJobs > 0) &&
                      !sendBlocked
                        ? () => void send(draft, true)
                        : undefined
                    }
                    backgroundTitle={`${modSymbol()}+Shift+Enter: it works on its own copy while you keep going`}
                    onBestOf={
                      !signedOut && account && target.kind === "model" && !sendBlocked
                        ? askBestOf
                        : undefined
                    }
                    asked={crewAsked}
                  >
                    <CrewBar account={account} source={source} />
                    <AssistChips />
                  </PlusMenu>
                  <ModeMenu
                    mode={
                      debugMode ? "debug" : mode === "chat" ? "ask" : planFirst ? "plan" : "edit"
                    }
                    disabled={agentRunning}
                    onPick={(next) => {
                      if (next === "debug") {
                        setDebugMode(true);
                        setMode("composer");
                        return;
                      }
                      setDebugMode(false);
                      setMode(next === "ask" ? "chat" : "composer");
                      if (next !== "ask" && planFirst !== (next === "plan")) togglePlanFirst();
                    }}
                  />
                  {!signedOut && account && (
                    <ModelPicker
                      account={account}
                      target={target}
                      onTarget={setTarget}
                      onAccount={setAccount}
                      agents={agents}
                      recorded={replay}
                    />
                  )}
                  <div className="ml-auto flex items-center gap-1">
                    {signedOut && !replay && gate === "open" ? (
                      <Link
                        to="/login"
                        search={{ next: "/app" }}
                        className={cn(
                          buttonVariants({ size: "sm" }),
                          "h-8 rounded-full pointer-coarse:h-11",
                        )}
                      >
                        Sign in to send
                      </Link>
                    ) : agentRunning ? (
                      <Button
                        type="button"
                        size="sm"
                        className="h-8 rounded-full pointer-coarse:h-11"
                        aria-label="Stop"
                        onClick={() => abortAgent()}
                      >
                        <Square className="size-3.5 fill-current" />
                        Stop
                      </Button>
                    ) : verbKind ? (
                      <Button
                        type="button"
                        size="sm"
                        className="h-8 rounded-full pointer-coarse:h-11"
                        disabled={verbDisabled}
                        aria-label={verbLabel}
                        onClick={runVerb}
                      >
                        {verbKind === "build" ? (
                          <Play className="size-3.5" />
                        ) : verbKind === "fix" ? (
                          <Undo2 className="size-3.5" />
                        ) : (
                          <Check className="size-3.5" />
                        )}
                        {verbLabel}
                      </Button>
                    ) : (
                      <Button
                        type="submit"
                        size="sm"
                        className="h-8 rounded-full pointer-coarse:h-11"
                        disabled={sendBlocked}
                        aria-label={sendLabel}
                        aria-busy={held !== null}
                      >
                        {held ? (
                          <LoaderCircle className="size-3.5 animate-spin" />
                        ) : sendPhase === "build" ? (
                          <Play className="size-3.5" />
                        ) : (
                          <ArrowUp className="size-3.5" />
                        )}
                        {sendLabel}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </div>
            {/* One quiet line under the box: what goes along, and what a send costs; why it cannot, only when it cannot. */}
            <div
              className="mt-1.5 flex min-w-0 items-start gap-3 px-1 text-xs text-subtle"
              data-composer-meta
            >
              {/* What an agent on someone else's server costs is not known here, but what it gets is. */}
              {target.kind === "acp" && target.remote ? (
                <WhatGoes agent={target.name} />
              ) : (
                <>
                  {autoPaths.length > 0 && (
                    <p
                      className="max-w-[45%] min-w-0 shrink-0 truncate"
                      title={autoPaths.join(" · ")}
                    >
                      With {autoPaths.map((p) => basename(p)).join(" · ")}
                    </p>
                  )}
                  {/* What it costs, and how: "Replay model · recorded runs · no API call · no cost". */}
                  <p
                    className="ml-auto min-w-0 text-right leading-snug text-balance"
                    title={gate === "open" ? `${quote.label} · ${quote.sub}` : undefined}
                  >
                    {gate === "open"
                      ? `${quote.label}${target.kind === "acp" ? ` · ACP ${target.name}` : ""} · ${quote.sub}`
                      : held
                        ? "Sends in a moment"
                        : gate === "retry"
                          ? `${noAccount}${failed === "signed-out" ? "" : " Send to try again."}`
                          : "\u00a0"}
                  </p>
                </>
              )}
            </div>
            <StandingRules />
            {user && activeProjectId && !agentRunning && target.kind === "model" && (
              <MemoryContextPreview
                key={`${user.id}:${activeProjectId}`}
                projectId={activeProjectId}
                draft={draft}
              />
            )}
            {quote.blocked && quote.blockReason && !(target.kind === "acp" && target.remote) && (
              <p className="mt-1 px-1 text-xs leading-snug text-warn">
                {quote.blockReason}{" "}
                {/* A cap is raised in Limits; a missing key or endpoint is added in Models. */}
                {/* Underlined: in a sentence, a link told apart by colour alone fails WCAG 1.4.1. */}
                <Link
                  to="/settings"
                  search={{ tab: quote.capped ? "limits" : "models" }}
                  className="text-accent underline underline-offset-2"
                >
                  {quote.capped ? "Limits" : "Models"}
                </Link>
              </p>
            )}
          </form>
          <input
            ref={attachRef}
            type="file"
            aria-label="Files or screenshots to attach"
            multiple
            className="hidden"
            suppressHydrationWarning
            onChange={(e) => {
              const list = e.target.files ? Array.from(e.target.files) : [];
              e.target.value = "";
              void attachFiles(list);
            }}
          />
        </div>
      </div>
    </div>
  );
}

function ConnectedRow({ model }: { model: string }) {
  const [github, setGithub] = useState<string | null>(null);
  const [tools, setTools] = useState<number | null>(null);
  const [pulse, setPulse] = useState<"model" | "github" | "tools" | null>(null);
  const seen = useRef<{ model: string; github: boolean; tools: number } | null>(null);
  // Connecting and disconnecting GitHub both happen in its dialog: read again once that has closed.
  const githubOpen = useIdeUi((s) => s.githubOpen);

  useEffect(() => {
    if (githubOpen) return;
    let cancel = false;
    const load = () => {
      void githubStatus()
        .then((next) => {
          if (!cancel) setGithub(next.connected ? (next.login ?? "GitHub") : "GitHub off");
        })
        .catch(() => {
          if (!cancel) setGithub("GitHub off");
        });
      void mcpStatus()
        .then((next) => {
          if (!cancel) setTools(next.servers.length);
        })
        .catch(() => {
          if (!cancel) setTools(0);
        });
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      cancel = true;
      window.removeEventListener("focus", load);
    };
  }, [githubOpen]);

  useEffect(() => {
    if (github === null || tools === null) return;
    const githubOn = github !== "GitHub off";
    const prev = seen.current;
    seen.current = { model, github: githubOn, tools };
    if (!prev) return;
    if (prev.model !== model) setPulse("model");
    else if (!prev.github && githubOn) setPulse("github");
    else if (tools > prev.tools) setPulse("tools");
  }, [model, github, tools]);

  const toolLabel =
    tools === null ? "Tools" : tools === 0 ? "No tools" : tools === 1 ? "1 tool" : `${tools} tools`;
  const mark = (which: "model" | "github" | "tools") =>
    pulse === which ? "connected-pulse rounded-full px-1" : undefined;
  return (
    <p
      className="mb-1.5 flex flex-wrap items-center gap-x-1.5 px-1 text-xs text-subtle"
      aria-label="Connected"
    >
      <span className={mark("model")}>{model}</span>
      <span aria-hidden>·</span>
      <span className={mark("github")}>{github ?? "GitHub"}</span>
      <span aria-hidden>·</span>
      <span className={mark("tools")}>{toolLabel}</span>
    </p>
  );
}

function EmptyComposer({
  suggestions,
  onPick,
  onMakeWebsite,
  onTryDemo,
  planFirst,
  replay,
}: {
  suggestions: string[];
  onPick: (s: string) => void;
  onMakeWebsite: () => void;
  onTryDemo: () => void;
  planFirst: boolean;
  replay: boolean;
}) {
  const fresh = useProjectFace().fresh;
  const shown = suggestions.slice(0, 3);
  if (fresh) {
    const website = canStartWebsite(replay);
    return (
      <div className="flex min-h-full flex-col justify-end gap-3 py-2" data-project-start>
        <div>
          <h2 className="text-sm font-medium text-fg">Start a project</h2>
          <p className="mt-1 text-sm text-muted">
            {replay
              ? "Try a recorded fix on sample code. No API key needed."
              : "Try a change on sample code or open your own project."}
          </p>
        </div>
        <div className="rise-in flex flex-col gap-2">
          {website && (
            <button
              type="button"
              className="flex min-h-11 w-full items-center rounded-xl border border-border bg-elevated px-3 text-left text-sm text-fg hover:border-fg/30"
              onClick={onMakeWebsite}
            >
              Make a website
            </button>
          )}
          <button
            type="button"
            className="flex min-h-11 w-full items-center rounded-xl border border-border bg-elevated px-3 text-left text-sm text-fg hover:border-fg/30"
            onClick={onTryDemo}
          >
            Try the demo
          </button>
          <button
            type="button"
            className="flex min-h-11 w-full items-center rounded-xl border border-fg/30 bg-elevated px-3 text-left text-sm font-medium text-fg hover:border-fg/50"
            onClick={() => useIdeUi.getState().setGithubOpen(true)}
          >
            Open a GitHub repo
          </button>
        </div>
      </div>
    );
  }
  return (
    // min-h-full, not h-full: with the guide it can be taller than the panel, and must scroll rather than spill off the top.
    <div className="flex min-h-full flex-col justify-end gap-3 py-2">
      <div>
        <h2 className="text-sm font-medium text-fg">Choose a task</h2>
        <p className="mt-1 text-sm text-muted">
          {planFirst
            ? "Review the plan, then choose Build it. You decide which edits to apply."
            : "Review the proposed edits before you apply them."}
        </p>
      </div>
      <ul className="space-y-2" aria-label="Suggested tasks">
        {shown.map((s) => (
          <li key={s}>
            <button
              type="button"
              className="flex min-h-[46px] w-full flex-wrap items-center gap-2 rounded-xl border border-border bg-elevated px-3 py-2.5 text-left text-sm text-fg hover:border-fg/30"
              onClick={() => onPick(s)}
            >
              <span className="min-w-0 flex-1 basis-40">{s}</span>
              {s === HELD_DEMO && (
                <span className="shrink-0 rounded-full border border-danger/40 px-1.5 py-px text-xs text-danger">
                  a check holds this
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <p className="text-xs leading-relaxed text-muted">
        Type @ to add a file, or select part of the preview for context.
      </p>
      <FirstRunGuide replay={replay} />
    </div>
  );
}

const PLAN_FIRST_KEY = "aperture-plan-first";
// The request being typed, for this tab only: it survives a reload and the trip to sign in and back.
const DRAFT_KEY = "aperture-composer-draft";
const DEMO_NEXT_KEY = "aperture-demo-next-dismissed";

/**
 * After a change is applied on the replay demo: what ran here was recorded,
 * on a sample project. Someone who picked a model of their own does not see it.
 * What runs on the visitor's own code is the GitHub side, in their own Actions
 * (Aperture Bot on their own key, Agent Check on none), and on the public demo this
 * editor with a key of their own, so that is where this points. Dismissed once, it
 * stays dismissed in this browser.
 */
function DemoNext() {
  const ownKey = useIdeUi((s) => s.aiMode === "demo");
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    try {
      setDismissed(window.localStorage.getItem(DEMO_NEXT_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);
  if (dismissed) return null;
  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(DEMO_NEXT_KEY, "1");
    } catch {
      // Storage blocked: it stays closed for this page.
    }
  }
  return (
    <div
      className="relative border-t border-border bg-elevated px-3 py-2.5"
      role="note"
      aria-label="Try it on your own code"
    >
      <button
        type="button"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={dismiss}
        className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded text-subtle hover:bg-elevated hover:text-fg"
      >
        <X className="size-3.5" />
      </button>
      <p className="pr-6 text-xs font-medium text-fg">
        That ran on harbor-api, a sample project, with recorded answers.
      </p>
      <p className="mt-0.5 text-xs text-muted">
        On your own repo, Aperture Bot turns an issue into a pull request.
        {ownKey && " With your own model key, Composer works on your code here too."}
      </p>
      <LearnMore>
        <p>
          It runs in your repo&apos;s GitHub Actions, on your own model key. Agent Check runs these
          same checks on every pull request, with no key at all.
        </p>
      </LearnMore>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Link to="/bot" hash="by-hand" className={cn(buttonVariants({ size: "sm" }))}>
          Set up Aperture Bot
        </Link>
        {ownKey && (
          <Link
            to="/settings"
            search={{ tab: "models" }}
            className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
          >
            Add a key
          </Link>
        )}
        <Link
          to="/bot"
          search={{ tab: "check" }}
          className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
        >
          Agent Check
        </Link>
      </div>
    </div>
  );
}

let counted: { github: unknown; files: unknown; commits: unknown; count: number } | null = null;

/** How many files of applied changes the repository does not have yet. Kept until one of its parts changes. */
function unsentFiles({ github, files, commits }: ReturnType<typeof useWorkspace.getState>): number {
  if (!github) return 0;
  if (counted?.github !== github || counted.files !== files || counted.commits !== commits) {
    const paths = commits.flatMap((commit) => commit.paths);
    counted = {
      github,
      files,
      commits,
      count: waitingToSend(github.stamps, files, paths).length,
    };
  }
  return counted.count;
}

/** What Composer should do next, shared by the strip and the one button. */
function useComposerMove(
  account: AccountSnapshot | null | undefined,
  source: ModelSource,
  fileList: string[],
) {
  const messages = useWorkspace((s) => s.messages);
  const running = useWorkspace((s) => s.agentRunning);
  const awaitingMsg = [...messages]
    .reverse()
    .find((m) => m.awaitingBuild && (m.plan?.length ?? 0) > 0);
  // As the review strip has them. Only what the next move turns on, so typing in a file does not draw this again.
  const staged = useWorkspace(
    useShallow((s) => {
      const edits = editsUnderCheck(s);
      const open = edits.find((edit) => edit.clash);
      return {
        count: edits.length,
        notes: notesOn(edits),
        clash: open?.clash && `${basename(open.path)} ${open.clash.text}.`,
        reviewed: edits.every((edit) => edit.reviewed),
      };
    }),
  );
  const drops = useWorkspace(dropNote);
  const unsent = useWorkspace(unsentFiles);
  const { seats, crew, replay } = useCrew(account, source);
  const { fresh } = useProjectFace();
  const atWork = modelSeats(crew);
  const others = modelSeats(offeredSeats(seats, [])).filter((seat) => !atWork.includes(seat));
  const proposed = awaitingMsg?.plan ? proposeWorkers(awaitingMsg.plan, fileList, crew) : [];
  const checkHint = useIdeUi((s) => s.checkHint);
  const next = nextAction({
    running,
    awaiting: Boolean(awaitingMsg),
    pending: staged.count,
    workerCount: proposed.length,
    crewModels: atWork.length,
    // A crew is for an open project, and a model on this computer works alone.
    models: fresh || !atWork.length ? [] : [...atWork, ...others].map((seat) => seat.label),
    messages: messages.length,
    noteCount: staged.notes,
    clash: staged.clash,
    reviewerLabel: reviewerSeat(crew, source)?.label,
    checks: staged.count > 0 ? (checkHint?.state ?? "running") : undefined,
    drops,
    reviewed: staged.count > 0 && staged.reviewed,
    noReviewer: replay,
    unsent,
    // The strip's own sentence, once every check is in.
    verdict:
      staged.count > 0 && checkHint && checkHint.state !== "running" && checkHint.settled !== false
        ? checkHint.headline
        : undefined,
  });
  // Signed out, the demo's red check is a hard stop: no Apply anyway beside Send back.
  const hint = ApplyOverride.gate(next, ApplyOverride.offered(useCurrentUser()));
  return { hint, awaitingMsg, proposed, crew, running };
}

function PlanChrome({
  confirmRef,
  actDisabled,
  account,
  source,
  fileList,
  canRun,
  onBuild,
  onSendNotes,
  onShowCrew,
  onFocus,
}: {
  confirmRef: { current: HTMLButtonElement | null };
  actDisabled?: boolean;
  account: AccountSnapshot | null | undefined;
  source: ModelSource;
  fileList: string[];
  canRun: boolean;
  onBuild: (message: ChatMessage, workers?: WorkerSpec[]) => void;
  onSendNotes: (edits: ChatMessage["edits"]) => void;
  /** Opens the menu that holds the crew. */
  onShowCrew: () => void;
  onFocus: () => void;
}) {
  const { hint, awaitingMsg, proposed, crew, running } = useComposerMove(account, source, fileList);

  const projectId = useWorkspace((s) => s.projectId);

  function actOnHint() {
    const pendingEdits = editsUnderCheck(useWorkspace.getState());
    if (hint.kind === "workers" && awaitingMsg) {
      confirmRef.current?.click();
      return;
    }
    if (hint.kind === "build" && awaitingMsg) {
      void onBuild(awaitingMsg);
      return;
    }
    if (hint.kind === "notes") {
      void onSendNotes(pendingEdits);
      return;
    }
    if (hint.kind === "reviewer") {
      if (!canRun) return;
      const workers = proposeReviewer(
        pendingEdits.map((e) => e.path),
        crew,
        source,
      );
      // With nobody in the crew the picked model reviews by itself, as one on this computer does,
      // or its answer is why it cannot.
      void submitAgent("Review the staged diffs.", "composer", workers[0]?.source ?? source, {
        agentId: null,
        agentLabel: "Review",
        phase: "skip",
        ...(workers.length ? { workers } : {}),
        role: "review",
        apiInstruction: reviewInstruction(pendingEdits.map((edit) => edit.path)),
        pendingEdits,
      });
      return;
    }
    if (hint.kind === "apply") {
      useWorkspace.getState().applyAllPending();
      return;
    }
    if (hint.kind === "fix") {
      sendBack(source);
      return;
    }
    if (hint.kind === "review") {
      const first = pendingEdits.find((edit) => edit.clash) ?? pendingEdits[0];
      if (first) useWorkspace.getState().openFile(first.path);
      if (first?.clash) useIdeUi.getState().setReveal({ path: first.path, line: first.clash.line });
      useIdeUi.getState().setMobilePane("editor");
      if (useIdeUi.getState().designOpen) useIdeUi.getState().setCodePeek(true);
      return;
    }
    if (hint.kind === "send") {
      useIdeUi.getState().setSendOpen(true);
      return;
    }
    if (hint.kind === "crew") {
      onShowCrew();
      return;
    }
    onFocus();
  }

  // One grid row for the strip and the worker card, however many of them show.
  return (
    <div className="min-w-0">
      <TaskStrip
        hint={hint}
        onAct={actOnHint}
        onAlt={() => useWorkspace.getState().applyAllPending({ anyway: hint.kind === "fix" })}
        actDisabled={actDisabled}
      />
      {awaitingMsg &&
        !running &&
        crew.length > 0 &&
        (proposed.length > 0 || (projectId && account)) && (
          <WorkerConfirm
            key={JSON.stringify([projectId, awaitingMsg.id])}
            confirmRef={confirmRef}
            plan={awaitingMsg.plan ?? []}
            account={account}
            source={source}
            disabled={!canRun}
            onConfirm={(workers) => void onBuild(awaitingMsg, workers)}
            onSingle={() => void onBuild(awaitingMsg)}
          />
        )}
    </div>
  );
}

function MessageList({
  running,
  quoteLabel,
  account,
  source,
  fileList,
  suggestions,
  onPick,
  onMakeWebsite,
  onTryDemo,
  planFirst,
  onSendNotes,
  onAnswer,
}: {
  running: boolean;
  quoteLabel: string;
  account: AccountSnapshot | null | undefined;
  source: Parameters<typeof quoteRuns>[1];
  fileList: string[];
  suggestions: string[];
  onPick: (text: string) => void;
  onMakeWebsite: () => void;
  onTryDemo: () => void;
  planFirst: boolean;
  onSendNotes: (edits: ChatMessage["edits"]) => void;
  /** Sends an answer to the agent's question as the next message. */
  onAnswer: (text: string, grant?: ScriptApproval, copyId?: string) => void;
}) {
  const messages = useWorkspace((s) => s.messages);
  const listRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const messageCount = useRef(0);
  const seen = useRef<Set<string> | null>(null);
  const [arrived, setArrived] = useState<string | null>(null);
  const notesRef = useRef(onSendNotes);
  const answerRef = useRef(onAnswer);
  notesRef.current = onSendNotes;
  answerRef.current = onAnswer;
  const answer = useCallback(
    (text: string, grant?: ScriptApproval, copyId?: string) =>
      answerRef.current(text, grant, copyId),
    [],
  );
  const last = messages[messages.length - 1];
  const memoryProject = useWorkspace((s) => s.projectId);
  const suggestion =
    memoryProject && !running && account ? suggestMemory(messages, memoryProject) : null;
  // The checks' verdict and the commit line come below a reply that is already there.
  const verdict = useIdeUi((s) => s.checkHint?.headline ?? "");
  const commits = useWorkspace((s) => s.commits.length);
  const streamKey = `${messages.length}:${last?.id ?? ""}:${last?.content.length ?? 0}:${last?.edits?.length ?? 0}:${last?.traces?.length ?? 0}:${last?.permissions?.length ?? 0}:${running ? "1" : "0"}:${verdict}:${commits}`;

  const toEnd = useCallback(() => {
    const el = listRef.current;
    if (el && messageCount.current > 0 && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    const ids = messages.map((message) => message.id);
    if (!seen.current) {
      seen.current = new Set(ids);
      return;
    }
    const added = ids.filter((id) => !seen.current?.has(id));
    seen.current = new Set(ids);
    if (added.length === 1) setArrived(added[0] ?? null);
  }, [messages]);

  useEffect(() => {
    const grew = messages.length > messageCount.current;
    messageCount.current = messages.length;
    if (grew) stickToBottom.current = true;
    toEnd();
  }, [streamKey, messages.length, toEnd]);

  // The box changes as well: a strip below it comes or goes, or a phone shows Composer again.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const observer = new ResizeObserver(toEnd);
    observer.observe(el);
    return () => observer.disconnect();
  }, [toEnd]);

  const notesById = useCallback((id: string) => {
    const msg = useWorkspace.getState().messages.find((m) => m.id === id);
    if (msg) notesRef.current(msg.edits);
  }, []);

  const replay = useIdeUi((s) => answersFromReplay(s.aiMode, s.aiAccount, source));
  const activeCopyId = useWorkspace((s) => s.activeCopyId);
  const shownCopy = activeCopyOf(openCopyIds(messages.flatMap((m) => m.edits ?? [])), activeCopyId);
  return (
    <div
      ref={listRef}
      className="aperture-scroll min-h-0 overflow-y-auto px-2.5 py-2"
      onScroll={(e) => {
        const el = e.currentTarget;
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 56;
      }}
    >
      {messages.length === 0 ? (
        <EmptyComposer
          suggestions={suggestions}
          onPick={onPick}
          onMakeWebsite={onMakeWebsite}
          onTryDemo={onTryDemo}
          planFirst={planFirst}
          replay={replay}
        />
      ) : (
        <div className="space-y-3">
          {messages.map((message) => (
            <div
              key={message.id}
              data-message-id={message.id}
              tabIndex={-1}
              className={message.id === arrived ? "rise-once" : undefined}
            >
              <MessageBlock
                message={message}
                checked={Boolean(
                  message.edits?.some(
                    (e) => e.status === "pending" && (e.copyId ?? null) === shownCopy,
                  ),
                )}
                running={running}
                quoteLabel={
                  message.awaitingBuild && !replay
                    ? quoteRuns(
                        account ?? null,
                        source,
                        billedWorkers(
                          message.plan,
                          fileList,
                          (n) => !quoteRuns(account ?? null, source, n).blocked,
                        ),
                      ).label
                    : quoteLabel
                }
                onSendNotes={notesById}
                answerable={!running && message.id === last?.id}
                onAnswer={answer}
              />
              {message.role === "assistant" && message.memoryReceipt && (
                <MemoryReceipt receipt={message.memoryReceipt} projectId={memoryProject} />
              )}
              {message.role === "assistant" &&
                !message.failed &&
                message.backgroundMemoryReceipts && (
                  <BackgroundMemoryReceipts
                    receipts={message.backgroundMemoryReceipts}
                    projectId={memoryProject}
                  />
                )}
              {last === message && memoryProject && suggestion && (
                <MemorySuggestion
                  key={memoryProject}
                  projectId={memoryProject}
                  messageId={message.id}
                  suggestion={suggestion}
                />
              )}
              {last === message &&
                memoryProject &&
                memoryProject === message.memoryProjectId &&
                message.memorySuggestionState === "saved" && (
                  <p role="status" className="mt-2 text-xs text-muted">
                    Saved to project memory.
                  </p>
                )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** "Save as skill": the run this reply ends, as a draft in .aperture/skills/ (`skill-draft.ts`). Once per run. */
function SaveSkillButton({ messageId }: { messageId: string }) {
  const last = useWorkspace((s) => isLastReplyOfRun(s.messages, messageId));
  const [saved, setSaved] = useState<{ path: string; name: string } | null>(null);
  const exists = useWorkspace((s) => (saved ? s.files[saved.path] !== undefined : false));
  // The same kind of task asked for before in this thread: offered as a skill, made from both runs.
  const repeat = useWorkspace((s) => (last ? repeatOf(s.messages, messageId, s.files) : null));
  const earlier = useWorkspace((s) => (repeat ? requestOf(s.messages, repeat) : null));
  const dismissed = useWorkspace(
    (s) => s.messages.find((m) => m.id === messageId)?.skillHint === "dismissed",
  );
  const save = (alsoFrom?: string) => {
    const ws = useWorkspace.getState();
    const draft = skillFromRun(ws.messages, messageId, ws.files, new Date(), alsoFrom);
    if (!draft) {
      toast.error("This run has no plan or change to make a skill from.");
      return;
    }
    ws.createFile(draft.path, draft.text);
    useIdeUi.getState().setMobilePane("editor");
    setSaved({ path: draft.path, name: draft.name });
    toast.success(
      `Saved as skill ${draft.name}. Edit its steps, and the agent loads it for tasks like this.`,
    );
  };
  if (!last) return null;
  if (saved && exists) {
    return (
      <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-subtle">
        <span>Saved as skill</span>
        <button
          type="button"
          title={`Open ${saved.path}`}
          className="min-h-6 rounded border border-border px-1.5 py-px font-mono text-xs text-muted hover:text-fg"
          onClick={() => {
            useWorkspace.getState().openFile(saved.path);
            useIdeUi.getState().setMobilePane("editor");
          }}
        >
          {saved.name}
        </button>
      </p>
    );
  }
  if (repeat && earlier && !dismissed) {
    return (
      <div
        className="mt-2 rounded-xl border border-border bg-bg px-3 py-2"
        role="note"
        aria-label="Save this as a skill"
      >
        <p className="text-xs text-pretty text-muted">
          You asked for this before: “{earlier.split("\n")[0]!.slice(0, 80)}”. Save it as a skill,
          and the agent does it the same way every time.
        </p>
        <div className="mt-2 flex items-center gap-2">
          <Button size="sm" onClick={() => save(repeat)}>
            Save as skill
          </Button>
          <button
            type="button"
            className="min-h-6 px-1 text-xs text-subtle hover:text-fg"
            onClick={() =>
              useWorkspace.getState().patchMessage(messageId, { skillHint: "dismissed" })
            }
          >
            Not now
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-2">
      <button
        type="button"
        title="Turn this run into a skill in .aperture/skills/: the agent, and Aperture Bot, load it for tasks like this one"
        className="min-h-6 rounded-md border border-border px-2 py-0.5 text-xs text-muted hover:text-fg"
        onClick={() => save(repeat ?? undefined)}
      >
        Save as skill
      </button>
    </div>
  );
}

function LessonBar({
  messageId,
  saved,
  disabled,
}: {
  messageId: string;
  saved?: "up" | "down";
  disabled: boolean;
}) {
  const [missed, setMissed] = useState(false);
  const [note, setNote] = useState("");
  const standing = useSyncExternalStore(
    subscribeStanding,
    () => readStanding().find((rule) => rule.id === messageId)?.line ?? null,
    () => null,
  );
  if (standing && !missed) {
    return (
      <div className="mt-2 flex items-center gap-2 text-xs text-subtle">
        <span title="Kept in this browser and sent with every task. Not written into the repository, and not a bot rule.">
          Saved for every project
        </span>
        <button
          type="button"
          className="underline disabled:opacity-40"
          disabled={disabled}
          onClick={() => clearStanding(messageId)}
        >
          Undo
        </button>
      </div>
    );
  }
  if (saved && !missed) {
    return (
      <div className="mt-2 flex items-center gap-2 text-xs text-subtle">
        <span title="In .aperture/lessons.md. The GitHub bot reads it once the file is in the repository. It is not a permission.">
          Saved in this project
        </span>
        <button
          type="button"
          className="underline disabled:opacity-40"
          disabled={disabled}
          onClick={() => useWorkspace.getState().clearLesson(messageId)}
        >
          Undo
        </button>
      </div>
    );
  }
  return (
    <div className="mt-2">
      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={disabled}
          className="min-h-6 rounded-md border border-border px-2 py-0.5 text-xs text-muted hover:text-fg disabled:opacity-40"
          onClick={() => useWorkspace.getState().recordLesson(messageId, "up", "")}
        >
          Worked
        </button>
        <button
          type="button"
          disabled={disabled}
          className="min-h-6 rounded-md border border-border px-2 py-0.5 text-xs text-muted hover:text-fg disabled:opacity-40"
          onClick={() => setMissed(true)}
        >
          Missed
        </button>
      </div>
      {missed && (
        <form
          className="mt-1.5 grid grid-cols-1 gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (!note.trim()) return;
            useWorkspace.getState().recordLesson(messageId, "down", note);
            setNote("");
            setMissed(false);
          }}
        >
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="What should it do next time?"
            className="h-8 w-full min-w-0 rounded-md border border-border bg-bg px-2 py-1 text-xs text-fg"
          />
          <button
            type="submit"
            disabled={disabled || !note.trim()}
            title="Writes .aperture/lessons.md. The GitHub bot reads it from the repository. It is not a permission."
            className="rounded-md border border-border px-2 text-xs text-fg disabled:opacity-40"
          >
            This project
          </button>
          <button
            type="button"
            disabled={disabled || !note.trim()}
            title="Stays in this browser, for every project. It is not saved on the account or written into the repository."
            className="rounded-md border border-border px-2 text-xs text-fg disabled:opacity-40"
            onClick={() => {
              saveStanding(messageId, note);
              setNote("");
              setMissed(false);
            }}
          >
            Every project
          </button>
        </form>
      )}
    </div>
  );
}

function TaskStrip({
  hint,
  onAct,
  onAlt,
  actDisabled,
}: {
  hint: {
    title: string;
    cta: string;
    kind: string;
    altKind?: string;
    altCta?: string;
    tone?: "ok" | "danger";
  };
  onAct: () => void;
  onAlt?: () => void;
  actDisabled?: boolean;
}) {
  const agentRunning = useWorkspace((s) => s.agentRunning);
  const indexing = useWorkspace((s) => s.indexing);
  const messages = useWorkspace((s) => s.messages);
  const designOpen = useIdeUi((s) => s.designOpen);
  const task = resolveAgentTask({ running: agentRunning, indexing, preview: designOpen, messages });
  const pct =
    task.total > 0 ? Math.round((task.done / task.total) * 100) : task.kind === "running" ? 40 : 0;
  // Nothing asked yet: the empty Composer says what to do, so a second "Describe the change" above it is noise.
  if (hint.kind === "compose" && messages.length === 0 && !agentRunning) return null;
  const VerdictIcon = hint.tone === "ok" ? Check : hint.tone === "danger" ? X : null;
  // Build it, Apply and Send back are the composer's one button. The sentence stays.
  const verb = hint.kind === "build" || hint.kind === "apply" || hint.kind === "fix";

  return (
    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-2.5">
      {/* Progress only while there is some: an empty bar before the first step read as a blank box, and a
          finished plan's full bar would just squeeze the title. */}
      {task.done > 0 && task.done < task.total && (
        <span className="relative h-1 w-12 shrink-0 overflow-hidden rounded-full bg-elevated">
          <span
            className="absolute inset-y-0 left-0 rounded-full bg-accent"
            style={{ width: `${pct}%` }}
          />
        </span>
      )}
      <span
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1",
          hint.tone ? "text-[12px] font-medium" : "text-xs text-muted",
          hint.tone === "ok" && "text-ok",
          hint.tone === "danger" && "text-danger",
        )}
        title={hint.title}
        data-verdict={hint.tone}
      >
        {VerdictIcon && <VerdictIcon className="size-3.5 shrink-0" aria-hidden />}
        <span className="truncate">{hint.title}</span>
      </span>
      {hint.kind !== "wait" && hint.altCta && !verb && hint.altKind !== "apply" && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          // Beside the editor, the one Apply, and on a red check Send back and Apply anyway, are in the verdict
          // above the diff. This copy stays for the phone, where Composer is its own screen.
          className={cn("h-6 shrink-0 px-2", hint.altKind === "apply" && "md:hidden")}
          disabled={actDisabled && hint.kind !== "fix"}
          onClick={onAlt}
        >
          {hint.altCta}
        </Button>
      )}
      {hint.kind !== "wait" && hint.kind !== "compose" && !verb && (
        <Button
          type="button"
          size="sm"
          className={cn(
            "h-6 shrink-0 px-2",
            (hint.kind === "apply" || hint.kind === "fix") && "md:hidden",
          )}
          // What Composer does needs a model. Looking at the change, and sending it, do not.
          disabled={actDisabled && hint.kind !== "review" && hint.kind !== "send"}
          onClick={onAct}
        >
          {hint.cta}
        </Button>
      )}
    </div>
  );
}

function AnalyzingCard({ status }: { status?: string }) {
  return (
    <div className="analyze-card mt-3 rounded-xl border border-border px-4 py-7 text-center">
      <ApertureMark className="generate-spin mx-auto size-8 text-accent" />
      <p className="mt-3 text-sm font-medium text-fg">{status || "Analyzing your code…"}</p>
      <p className="mt-1 text-xs text-subtle">Scanning the selection.</p>
    </div>
  );
}

function CommitLine({ messageId }: { messageId: string }) {
  const commit = useWorkspace(
    (s) => [...s.commits].reverse().find((row) => row.messageId === messageId) ?? null,
  );
  const latest = useWorkspace((s) => s.commits.at(-1)?.id ?? null);
  if (!commit) return null;
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-bg px-3 py-2">
      <div className="min-w-0 text-xs text-muted">
        <p className="truncate font-mono" title={commit.message}>
          {commit.message}
        </p>
        {commit.checked && <p>{commit.checked}</p>}
      </div>
      {commit.id === latest && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            const reverted = useWorkspace.getState().revertCommit(commit.id);
            if (!reverted.ok) toast.error(reverted.error);
            else
              toast.success(`Reverted “${reverted.commit.message}”`, {
                description: newerStays(reverted.newer),
              });
          }}
        >
          <Undo2 className="size-3.5" />
          Revert
        </Button>
      )}
    </div>
  );
}

const STAGED_LOOK = {
  safe: { Icon: Check, ink: "border-ok/40 text-ok" },
  open: { Icon: MessageSquare, ink: "border-border text-fg" },
  held: { Icon: X, ink: "border-danger/40 text-danger" },
};

/** The check strip's verdict, echoed on the Composer message that staged the change. */
function StagedVerdict({ look, headline }: { look: keyof typeof STAGED_LOOK; headline: string }) {
  const { Icon, ink } = STAGED_LOOK[look];
  return (
    <p
      data-staged-verdict={look}
      className={cn(
        "flex items-start gap-1.5 rounded-xl border px-3 py-2 text-[13px] leading-snug font-medium",
        ink,
      )}
    >
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{headline}</span>
    </p>
  );
}

const MessageBlock = memo(function MessageBlock({
  message,
  checked,
  running,
  quoteLabel,
  onSendNotes,
  answerable = false,
  onAnswer,
}: {
  message: ChatMessage;
  /** Its change waits on the copy on screen, which is the one that the checks are about. */
  checked: boolean;
  running: boolean;
  quoteLabel: string;
  onSendNotes: (id: string) => void;
  /** The latest reply, and nothing running: its question's answers can be clicked. */
  answerable?: boolean;
  onAnswer?: (text: string, grant?: ScriptApproval, copyId?: string) => void;
}) {
  const runningMode = useWorkspace((s) => s.runningMode);
  const approving = useRef(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  // The staged change's verdict, said here too, so the answer is where you are reading.
  const verdictState = useIdeUi((s) => s.checkHint?.state);
  const verdictHeadline = useIdeUi((s) => s.checkHint?.headline);
  const verdictSettled = useIdeUi((s) => s.checkHint?.settled !== false);
  const verdictOpen = useIdeUi((s) => s.checkHint?.open === true);
  // Only the last runs can be undone, and each of them once.
  const undoable = useWorkspace((s) => s.checkpoints.some((c) => c.id === message.checkpointId));
  const content = typeof message.content === "string" ? message.content : "";
  if (message.role === "user") {
    if (message.automatic) {
      return (
        <div
          className="rounded-xl border border-dashed border-border px-3 py-2"
          title="Sent by the editor after running the tests, not typed by you"
        >
          <p className="flex items-center gap-1 text-xs font-medium text-subtle">
            <FlaskConical className="size-3" aria-hidden />
            Automatic
          </p>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-muted">{content}</p>
        </div>
      );
    }
    return (
      <div className="rounded-xl border border-border bg-bg px-3 py-2">
        <p className="text-xs font-medium text-subtle">You</p>
        <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-fg">{content}</p>
        <MessageImages images={message.images} />
      </div>
    );
  }

  const traces = Array.isArray(message.traces) ? message.traces : [];
  const edits = Array.isArray(message.edits) ? message.edits : [];
  const plan = Array.isArray(message.plan) ? message.plan : [];
  const noteCount = notesOn(edits);
  const stagedVerdict =
    checked && verdictState && verdictState !== "running" && verdictSettled
      ? verdictHeadline
      : undefined;
  const stagedLook = verdictState === "failed" ? "held" : verdictOpen ? "open" : "safe";
  const empty = !content.trim();
  const live = running && empty && plan.length === 0;
  const waiting = Boolean(message.awaitingBuild && plan.length > 0);
  const analyzing = live && runningMode === "chat";

  return (
    <div>
      <p className="text-xs font-medium text-subtle">{message.agentLabel || "Composer"}</p>
      {plan.length > 0 && (
        <PlanCard
          entries={plan}
          awaitingBuild={waiting}
          onChange={
            running
              ? undefined
              : (next) => useWorkspace.getState().patchMessage(message.id, { plan: next })
          }
        />
      )}
      {!empty && !(message.question && content.trim() === message.question.text) && (
        <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-fg">{content}</p>
      )}
      {message.aside && <p className="mt-2 text-xs text-pretty text-muted">{message.aside}</p>}
      {traces.length > 0 &&
        (traces.length > 1 && !empty ? (
          <details className="mt-2">
            <summary className="flex min-h-11 cursor-pointer items-center text-xs text-subtle">
              {traces.length} steps
            </summary>
            <ul aria-label="Agent steps" className="space-y-1.5">
              {traces.map((trace, index) => (
                <TraceLine
                  key={trace.id}
                  trace={trace}
                  active={running && index === traces.length - 1}
                />
              ))}
            </ul>
          </details>
        ) : (
          <ul aria-label="Agent steps" className="mt-2 space-y-1">
            {traces.map((trace, index) => (
              <TraceLine
                key={trace.id}
                trace={trace}
                active={running && index === traces.length - 1}
              />
            ))}
          </ul>
        ))}
      {Array.isArray(message.mcpCalls) && message.mcpCalls.length > 0 && (
        <McpCallList messageId={message.id} calls={message.mcpCalls} />
      )}
      {message.permissions?.map((ask) => (
        <PermissionCard key={ask.id} messageId={message.id} ask={ask} />
      ))}
      {Array.isArray(message.skills) && message.skills.length > 0 && (
        <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-subtle">
          <span>Used {message.skills.length === 1 ? "skill" : "skills"}</span>
          {message.skills.map((path) => (
            <button
              key={path}
              type="button"
              title={`Open ${path}`}
              className="min-h-6 rounded border border-border px-1.5 py-px font-mono text-xs text-muted hover:text-fg"
              onClick={() => useWorkspace.getState().openFile(path)}
            >
              {skillName(
                path
                  .replace(/\/SKILL\.md$/i, "")
                  .split("/")
                  .pop() ?? path,
              )}
            </button>
          ))}
        </p>
      )}
      {Array.isArray(message.rules) && message.rules.length > 0 && (
        <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-subtle">
          <span>Followed {message.rules.length === 1 ? "rule" : "rules"}</span>
          {message.rules.map((path) => (
            <button
              key={path}
              type="button"
              title={`Open ${path}`}
              className="min-h-6 rounded border border-border px-1.5 py-px font-mono text-xs text-muted hover:text-fg"
              onClick={() => useWorkspace.getState().openFile(path)}
            >
              {path.split("/").pop()}
            </button>
          ))}
        </p>
      )}
      {/* The run that is on has no time yet, and its last call is never told of whole. */}
      {(message.figures?.ms || !running) && <RunFiguresLine figures={message.figures} />}
      {analyzing && <AnalyzingCard status={message.status} />}
      {live && !analyzing && (
        <p className="shimmer-text mt-2 text-sm text-muted">
          {message.permissions?.some(isWaiting)
            ? "Waiting for your answer…"
            : message.status || traces[traces.length - 1]?.name || "Planning…"}
        </p>
      )}
      {running && empty && plan.length > 0 && message.status && (
        <p className="shimmer-text mt-2 text-sm text-muted">{message.status}</p>
      )}
      {message.atWork && !workingHere(message.id) && (
        <p className="shimmer-text mt-2 text-sm text-muted">
          Working in another tab{message.status ? `: ${message.status}` : "…"}
        </p>
      )}
      {message.question && onAnswer && (
        <QuestionCard question={message.question} answerable={answerable} onAnswer={onAnswer} />
      )}
      {message.sandboxApproval && onAnswer && (
        <SandboxCard
          ask={message.sandboxApproval}
          answerable={answerable && !approvalBusy}
          onRun={async () => {
            const ask = parseSandboxApproval(message.sandboxApproval);
            if (!ask) {
              toast.error("This approval is no longer valid. Ask Composer to check again.");
              return;
            }
            if (approving.current) return;
            const ws = useWorkspace.getState();
            const copyId = message.copyId ?? ws.activeCopyId ?? undefined;
            const pending = (state: typeof ws) =>
              pendingForRun(listPendingEdits(state.messages), copyId, state.activeCopyId);
            const stillCurrent = (state: typeof ws) =>
              state.projectId === ask.projectId &&
              state.workspaceInstanceId === ws.workspaceInstanceId &&
              state.activeCopyId === ws.activeCopyId &&
              state.messages.at(-1)?.id === message.id &&
              !state.agentRunning;
            if (!stillCurrent(ws)) {
              toast.error("Open the original project and request a fresh approval.");
              return;
            }
            approving.current = true;
            setApprovalBusy(true);
            try {
              const files = await approvalSnapshot(ws.files, pending(ws), ask);
              if (!files || !stillCurrent(useWorkspace.getState())) {
                toast.error("The workspace changed. Ask Composer to check again.");
                return;
              }
              const response = await fetch("/api/sandbox-check", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ card: ask, files }),
              });
              const result = (await response.json()) as { approvalId?: string; error?: string };
              if (!response.ok || !validApprovalId(result.approvalId)) {
                toast.error(result.error || "Could not approve this sandbox run.");
                return;
              }
              const current = useWorkspace.getState();
              if (
                !stillCurrent(current) ||
                !(await approvalSnapshot(current.files, pending(current), ask)) ||
                !stillCurrent(useWorkspace.getState())
              ) {
                toast.error("The workspace changed. Ask Composer to check again.");
                return;
              }
              onAnswer(
                `Run \`npm run ${ask.script}\`. It is approved for this exact workspace.`,
                {
                  script: ask.script,
                  hosts: ask.hosts,
                  projectId: ask.projectId,
                  approvalId: result.approvalId,
                },
                copyId,
              );
            } catch {
              toast.error("Could not approve this sandbox run. Review the card and try again.");
            } finally {
              approving.current = false;
              setApprovalBusy(false);
            }
          }}
        />
      )}
      {content.trim() && !message.automatic && !live && !message.failed && (
        <LessonBar messageId={message.id} saved={message.lesson} disabled={running} />
      )}
      {!running &&
        !live &&
        !waiting &&
        !message.failed &&
        (plan.length > 0 || edits.length > 0) && <SaveSkillButton messageId={message.id} />}
      {message.failed && message.retry && !live && (
        <Button
          size="sm"
          variant="outline"
          className="mt-2"
          disabled={running}
          onClick={() => void retrySend(message.id)}
        >
          <RotateCcw className="size-3.5" />
          Retry
        </Button>
      )}
      {waiting && (
        <p className="mt-3 rounded-xl border border-border bg-bg px-3 py-2 text-xs text-muted">
          Nothing is written until you build. {quoteLabel}.
        </p>
      )}
      {edits.length > 0 && (
        <div className="mt-3 space-y-2">
          <button
            type="button"
            className="flex w-full items-center justify-between gap-2 rounded-xl border border-border bg-bg px-3 py-2 text-left"
            onClick={() => {
              const waits = edits.find((e) => e.status === "pending");
              const first = waits ?? edits[0];
              if (waits) useWorkspace.getState().setActiveCopy(waits.copyId ?? null);
              if (first) useWorkspace.getState().openFile(first.path);
              useIdeUi.getState().setMobilePane("editor");
              if (useIdeUi.getState().designOpen) useIdeUi.getState().setCodePeek(true);
            }}
          >
            <span className="min-w-0 truncate text-xs text-muted">
              {edits.filter((e) => e.status === "pending").length > 0
                ? `Staged ${edits.filter((e) => e.status === "pending").length} ${
                    edits.filter((e) => e.status === "pending").length === 1 ? "file" : "files"
                  } · review in the editor`
                : `${edits.filter((e) => e.status === "applied").length} applied`}
            </span>
            <span className="shrink-0 font-mono text-xs text-subtle">
              {edits
                .map((e) => e.path.split("/").pop())
                .slice(0, 3)
                .join(" · ")}
            </span>
          </button>
          {stagedVerdict && <StagedVerdict look={stagedLook} headline={stagedVerdict} />}
          {noteCount > 0 && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-bg px-3 py-2">
              <p className="min-w-0 text-xs text-muted">
                {noteCount} {noteCount === 1 ? "note" : "notes"} for Composer. {quoteLabel}.
              </p>
              <Button size="sm" disabled={running} onClick={() => onSendNotes(message.id)}>
                <MessageSquare className="size-3.5" />
                Send notes
              </Button>
            </div>
          )}
          {edits.some((e) => e.status === "applied") && <CommitLine messageId={message.id} />}
          {edits.some((e) => e.status === "applied") && undoable && (
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              onClick={() => undoChange(message.checkpointId)}
            >
              <Undo2 className="size-3.5" />
              Undo this run
            </Button>
          )}
        </div>
      )}
      {message.debug && <DebugBlock debug={message.debug} />}
    </div>
  );
});

function DebugBlock({ debug }: { debug: AgentDebug }) {
  return (
    <details className="mt-3 rounded-xl border border-border bg-bg px-3 py-2">
      <summary className="cursor-pointer text-xs text-subtle">
        Debug · {debug.model} · {debug.steps} {debug.steps === 1 ? "step" : "steps"}
      </summary>
      <pre className="aperture-scroll mt-2 max-h-64 overflow-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-muted">
        {`# system\n${debug.system}\n\n# user\n${debug.user}\n\n# response\n${debug.response}`}
      </pre>
    </details>
  );
}

function TraceLine({ trace, active = false }: { trace: ToolTrace; active?: boolean }) {
  const name = trace.name;
  const Icon = name.includes("plan")
    ? ListTodo
    : name.includes("edit") || name.includes("write") || name.includes("patch")
      ? FileDiff
      : name.includes("grep") || name.includes("search")
        ? Search
        : name.includes("read") || name.includes("file")
          ? FileSearch
          : Wrench;
  const label = TraceLabel.sentence(trace);
  const took = TraceLabel.duration(trace.ms);

  return (
    <li
      className={cn(
        "flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs",
        active ? "border-accent/40 bg-accent/10 text-fg" : "border-border/80 bg-bg text-muted",
      )}
    >
      <Icon
        className={cn("size-3.5 shrink-0", active ? "text-accent" : "text-subtle")}
        strokeWidth={1.7}
      />
      <span className="truncate text-fg" title={label}>
        {label}
      </span>
      {took ? (
        <span className="ml-auto shrink-0 tabular-nums text-subtle">{took}</span>
      ) : (
        <span className="ml-auto" />
      )}
      {active ? (
        <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent" aria-hidden />
      ) : (
        <Check className="size-3 shrink-0 text-ok" strokeWidth={2.4} aria-hidden />
      )}
    </li>
  );
}
