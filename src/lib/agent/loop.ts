import { PrivacyModePolicy } from "../security/privacy-mode.ts";
import { withProjectContext } from "./project-memory";
import { receiptForCompletedContext, type MemoryContextReceipt } from "./memory-receipt";
import { subjectOf } from "./subject";
import { filesAbout, indexFiles, semanticSearch, showHits } from "@/lib/indexer/search";
import { repoMap } from "@/lib/indexer/repo-map";
import { pickLoopFiles } from "@/lib/security/agent-files";
import { applySearchReplace } from "./apply-edit";
import { REDACTED_RULE } from "./unredact";
import type { ChatMessage, Completion, CompletionCfg } from "./complete.server";
import type { AgentToolDef } from "./tools";
import type { AgentStreamEvent } from "./events";
import { executeTool, toolsForStep, type ToolContext } from "./tools";
import { MAX_CALLS, parseCall, partitionCalls, runBatch, TORN_CALL } from "./parallel";
import { failureOf, ProviderFailure } from "./provider-failure";
import { OutputStore, RepeatGuard, withTimeLimit } from "./guards";
import { checkWebUrl, MAX_FETCHES, pastedHosts } from "./web";
import { questionReply, type AgentQuestion } from "./ask";
import type { AgentInput, AgentResult } from "./types";
import { findRules } from "@/lib/workspace/rules";
import { RuleLoader } from "@/lib/workspace/scoped-rules";
import { isSkillPath, projectSkills, skillsIndex } from "@/lib/workspace/skills";
import {
  LESSONS_PATH,
  formatSpot,
  lessonsForPrompt,
  refusalsForPrompt,
  standingForPrompt,
} from "@/lib/workspace/lessons";
import { expandMentions, mentionQuery, parseMentions } from "@/lib/workspace/mentions";
import { autoContextPaths, formatAutoContext } from "./auto-context";
import { formatUiGraph, isUiTask, nearestUiFiles } from "./ui-graph";
import { compactLoopMessages } from "./compact";
import { editTurnStop } from "./cost";
import { failureLine } from "@/lib/billing/link-check";
import { inTurnCheckPrompt } from "@/lib/workspace/checks";
import { reviewContext, withReviewLine } from "@/lib/workspace/diff-notes";
import { applyStackMemory, formatStackContext } from "./stack";
import { isSecretPath, sanitizeFileMap, redactSecrets, safeRelPath } from "@/lib/security/redact";
import { acpSystemPreamble, acpTraceName, builtinById } from "@/lib/acp/kinds";
import { holdWrites, type McpWrite } from "@/lib/mcp/call";
import type {
  AgentDebug,
  PlanEntry,
  ProposedEdit,
  SandboxApproval,
  ToolTrace,
  VerifyReport,
} from "@/lib/workspace/types";
import { planReadyText, resolveAgentPhase, shouldAwaitBuild, toolKindFor } from "./phase";
import { appendVerify, recapNames, type UsedIn } from "./verify";
import { askInProcess, type CodeAsk, type LanguageHost } from "./code-intel";
import { parseLoader } from "./parse-host";
import { isTsPath } from "@/lib/workspace/tsc-core";
import type { ParseCheck } from "@/lib/workspace/ts-parse";
import { alreadyScheduledText, canHandOff, handoffToolText } from "./browser-handoff";
import { sandboxAsk, scriptBody } from "@/lib/sandbox/policy";
import { scriptApprovalFor } from "./approval-scope";
import { APPROVAL_EXPIRED, sandboxApprovalFor } from "@/lib/sandbox/approval";
import type { ProjectExecutionPolicy } from "./execution-policy";
import { takesBack } from "@/lib/workspace/edits";
import { mergeEdits as overlayEdits } from "@/lib/workspace/preview-check";
import {
  chooseVerifyScript,
  failedLine,
  fixPrompt,
  notRunReport,
  reportFromRun,
  shouldAutoVerify,
  verifiedLine,
} from "@/lib/sandbox/auto-verify";
import {
  askedFor,
  blameFor,
  comparableEdits,
  comparableFailure,
  comparableScript,
} from "@/lib/sandbox/old-failures";
import {
  MIN_STEP_MS,
  StepTimeExpired,
  noTimeToRunText,
  outOfTimeText,
  runAllowance,
  timeLeft,
} from "./turn-budget";
import { runnableScripts } from "@/lib/sandbox/policy";
import {
  carriedSkillsLine,
  missingResult,
  skillCheckLines,
  skillCheckResult,
  skillChecksFor,
  skillFixPrompt,
  type SkillCheckResult,
} from "./skill-checks";

/** Said when the model's length limit ended its last words. */
const CUT_OFF =
  'The model reached the length limit of a reply here. Say "continue" to get the rest.';

const MAX_PLAN_STEPS = 8;
const MAX_BUILD_STEPS = 12;

function flavorOf(input: AgentInput) {
  const id = input.agentId;
  if (!id) return null;
  return builtinById(id);
}

function systemPrompt(
  mode: AgentInput["mode"],
  rules: string | null,
  flavorKind: string | null,
  phase: ReturnType<typeof resolveAgentPhase>,
  role?: AgentInput["role"],
): string {
  const preamble = flavorKind
    ? acpSystemPreamble(flavorKind)
    : "You are Aperture, an AI coding agent inside a web IDE.";
  const composerLine =
    role === "review"
      ? "Review mode: call note_diff with bug and confidence. A note is kept only when bug is true and confidence is at least 0.8. No style notes. If nothing is wrong, say so and call nothing. Do not call propose_edit."
      : phase === "plan"
        ? "Plan mode: inspect the repo with search and read. Call set_plan with 3–7 short steps. Then write a brief approach (files, method, risks, out of scope). Do not edit. Stop and wait — the user clicks Build it."
        : phase === "build"
          ? "Build mode: the user approved the plan. Execute it. Call propose_edit for each change, and in the same response call set_plan with the statuses those edits complete: a cleanly staged edit ends the turn. Do not expand scope. Do not restart the plan."
          : "Composer mode: call set_plan with 3–7 short steps before any propose_edit. Keep the plan visible. Update statuses as you complete steps, then edit.";
  const base = [
    preamble,
    "You operate on a virtual workspace snapshot. Tools see the live snapshot, including staged edits.",
    "Always inspect code with semantic_search, grep, or read_file before editing. A repo map of symbols is in the context — use it to pick the file.",
    "You may call several search and read tools in one step; they run in parallel.",
    "Prefer the smallest unique search/replace in a file that exists. When they ask for something the project does not have, create only the files that request needs: propose_edit with an empty search and the whole file as replace. A site is index.html, plus a stylesheet only if the page needs one. Do not create a file they did not ask for.",
    "Cite paths as path:line when answering questions.",
    role === "review"
      ? "When you find an issue, call note_diff. Do not dump entire files into chat unless asked."
      : "When the user wants a change, call propose_edit with confidence from 0 to 1. Below 0.8 the edit is dropped and the turn stops. To remove a file or a folder, call delete_file. To rename or move one, call move_file. Do not delete a file by emptying it. Do not dump entire files into chat unless asked.",
    "The user may attach files with @path, @codebase (indexed search), or @repo-map. Treat those as the primary context.",
    "mcp_call uses MCP servers from Settings → Agents. Read-only tools return now. Anything that changes state waits for the user to confirm.",
    "Never repeat API keys, tokens, passwords, private keys, or secret-looking strings. If one appears, write [redacted].",
    REDACTED_RULE,
    "For UI work, reuse tokens and classes from the UI context. Do not invent a palette.",
    "The ## Stack section in project rules is auto-maintained. Reuse that runtime, layout, and tokens.",
    mode === "composer" && role !== "review" && phase !== "plan"
      ? "Harness loop: follow the committed lessons. When an observation says a turn was missed or a check failed, and no lesson already says it, call propose_edit once on .aperture/lessons.md with one new bullet. If that file does not exist, pass an empty search and the bullet as replace. Do not rewrite the file. Do not edit it for any other reason."
      : "",
    mode === "inline"
      ? "Inline mode: return one focused replacement for the selection."
      : mode === "composer"
        ? composerLine
        : "Ask mode: answer questions. You may search and read. Do not call set_plan or propose_edit. Nothing is written.",
  ]
    .filter(Boolean)
    .join(" ");
  if (!rules) return base;
  return `${base}\n\nProject rules (follow these):\n${rules.slice(0, 6000)}`;
}

function fileTree(files: Record<string, string>): string {
  return Object.keys(files)
    .sort()
    .map((p) => `- ${p} (${files[p]!.split("\n").length} lines)`)
    .join("\n");
}

function packDebug(
  input: AgentInput,
  provider: string,
  system: string,
  user: string,
  response: string,
  steps: number,
): AgentDebug | undefined {
  if (!input.debug) return undefined;
  return {
    model: provider,
    steps,
    system: redactSecrets(system).slice(0, 6000),
    user: redactSecrets(user).slice(0, 6000),
    response: redactSecrets(response).slice(0, 6000),
  };
}

function toPlainArgs(
  args: Record<string, unknown>,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(args)) {
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      out[key] = value;
    } else if (value === undefined) {
      continue;
    } else {
      out[key] = JSON.stringify(value);
    }
  }
  return out;
}

/**
 * One edit a file, from the project's text to where the turn left it. What leaves the file as the project has it is
 * nothing, unless a change `waited` for that file: then the editor has to hear that it was taken back.
 */
function mergeEdits(
  edits: ProposedEdit[],
  project: Record<string, string>,
  waited: Set<string>,
): ProposedEdit[] {
  const byPath = new Map<string, ProposedEdit>();
  for (const edit of edits) {
    const prev = byPath.get(edit.path);
    // The last edit says whether the file is there at the end: a file written
    // again after a move away is a change.
    const next: ProposedEdit = prev
      ? {
          ...edit,
          oldText: prev.oldText,
          description: `${prev.description}; ${edit.description}`,
          ...(prev.movedFrom && !edit.deleted && { movedFrom: prev.movedFrom }),
        }
      : { ...edit };
    // Moved away and back again.
    if (next.movedFrom === next.path) delete next.movedFrom;
    byPath.set(edit.path, next);
  }
  return [...byPath.values()].filter((edit) => waited.has(edit.path) || !takesBack(edit, project));
}

function buildContextMessage(
  input: AgentInput,
  files: Record<string, string>,
  leftOut: string[] = [],
): string {
  const mentioned = parseMentions(input.instruction, files);
  const extra = expandMentions(mentioned, files);
  const auto = (
    input.focusPaths?.length
      ? input.focusPaths
      : autoContextPaths({
          activePath: input.activePath ?? null,
          openTabs: input.openTabs ?? [],
          recentPaths: input.recentPaths ?? [],
          mentioned,
        })
  ).filter((path) => files[path] !== undefined && !mentioned.includes(path));
  const map = repoMap(files, () => [
    ...mentioned,
    ...auto,
    ...filesAbout(indexFiles(files), subjectOf(input)),
  ]);
  const parts = [
    `Workspace files:\n${fileTree(files)}`,
    leftOut.length
      ? `Too large to include (do not create, edit, move or delete these): ${leftOut.slice(0, 50).join(", ")}${leftOut.length > 50 ? ", …" : ""}`
      : "",
    `Repo map:\n${map || "(no symbols)"}`,
    input.activePath ? `Active file: ${input.activePath}` : "",
    input.selection
      ? `Selection in ${input.selection.path} L${input.selection.fromLine}-L${input.selection.toLine}:\n${input.selection.text}`
      : "",
    input.userMove ?? "",
    input.runtime ? redactSecrets(input.runtime.slice(0, 4000)) : "",
  ];
  if (mentioned.includes("repo-map")) {
    parts.push("Attached @repo-map: the symbol map above is the map of this repo.");
  }
  if (mentioned.includes("codebase")) {
    const query = mentionQuery(input.instruction) || input.instruction;
    const hits = semanticSearch(indexFiles(files), query, 6, 18);
    parts.push(`Attached @codebase:${hits.length ? `\n${showHits(hits)}` : " nothing matches."}`);
  }
  if (extra.length > 0) {
    parts.push(
      "Attached with @:\n" + extra.map((file) => `### ${file.path}\n${file.content}`).join("\n\n"),
    );
  }
  const autoBlock = formatAutoContext(auto, files);
  if (autoBlock) parts.push(autoBlock);
  const graph = formatUiGraph(files, input.instruction, input.activePath ?? null);
  if (graph) parts.push(graph);
  if (!findRules(files)) parts.push(formatStackContext(files));
  return parts.filter(Boolean).join("\n\n");
}

/** One script run in a sandbox, as the server's runner reports it. */
/** Calls that stage an edit, and so change what a read or a run would find. */
const EDIT_TOOLS = new Set(["propose_edit", "rename_symbol", "move_file", "delete_file"]);

/** `full`: the whole log when `text` shows only its end, for the agent to read back (`guards.ts`). */
export type ScriptOutcome = { text: string; passed: boolean; ran: boolean; full?: string };

/** MCP tools for this account, and a way to call one. */
export type McpTools = {
  note: string;
  /** What a read returned, or the write to put to the person first. */
  call:
    | ((
        server: string,
        tool: string,
        args: string,
      ) => Promise<{ text: string } | { write: McpWrite }>)
    | null;
};

/**
 * What the loop needs from wherever it runs. The server passes its model
 * clients, its sandbox and the account's MCP servers; the browser, for a model
 * on the person's own machine, passes a model client and nothing else.
 */
export type LoopHost = {
  complete: (
    cfg: CompletionCfg,
    messages: ChatMessage[],
    useTools: boolean,
    signal?: AbortSignal,
    tools?: AgentToolDef[],
  ) => Promise<Completion>;
  completeStreaming: (
    cfg: CompletionCfg,
    messages: ChatMessage[],
    useTools: boolean,
    onText: (delta: string) => void,
    signal?: AbortSignal,
    tools?: AgentToolDef[],
  ) => Promise<Completion>;
  /** Runs a package.json script in a sandbox, for a request with a known owner, in at most `maxMs` when given. */
  runScript?: (
    userId: string,
    files: Record<string, string>,
    script: string,
    signal?: AbortSignal,
    maxMs?: number,
    /** The person allowed this script to reach hosts named in its body. */
    approvalId?: string,
    projectId?: string | null,
    /** The edits staged so far, one a file: `files` has them already, with what is hidden from the agent left out. */
    edits?: ProposedEdit[],
    /** Explicit baseline purpose, distinct from an ordinary run with no staged edits. */
    purpose?: "baseline",
  ) => Promise<ScriptOutcome>;
  mcp?: (userId: string | undefined, files: Record<string, string>) => Promise<McpTools>;
  /** Reads a web page for `web_fetch`, on a host in `hosts` only (`web.ts`); the server has it, a tab does not. */
  webFetch?: (url: string, hosts: Set<string>, signal?: AbortSignal) => Promise<string>;
  /** Loads TypeScript's parser, where the host has it, for an edit Lezer says does not parse. */
  parser?: () => Promise<ParseCheck>;
  /** Or asks it elsewhere, about one text: the tab's worker, for a model on this machine. */
  parseAsync?: (path: string, text: string) => Promise<string[] | null>;
  /**
   * The compiler and its library files, where the host has them: the agent's
   * find_references and rename_symbol, and the recap's "Elsewhere:" line.
   * Loaded on first use.
   */
  language?: () => Promise<LanguageHost>;
  /** The same answers from a compiler elsewhere: the tab's worker, for a model on this machine. */
  askCode?: CodeAsk;
  /** True while an earlier attempt's saved steps are played back (`journal.ts`): that takes no time. */
  replaying?: () => boolean;
};

export async function runLoop(
  asked: AgentInput,
  config: CompletionCfg & {
    userId?: string;
    deadline?: number;
    executionPolicy?: ProjectExecutionPolicy;
    projectContext?: string;
    memoryReceipt?: MemoryContextReceipt;
  },
  emit: (event: AgentStreamEvent) => void,
  signal: AbortSignal | undefined,
  host: LoopHost,
): Promise<AgentResult> {
  const { memoryReceipt, ...cfg } = config;
  // As the files below: whoever starts a run, no key or password in it goes to the model.
  const input: AgentInput = {
    ...asked,
    instruction: redactSecrets(asked.instruction),
    history: asked.history.map((turn) => ({ ...turn, content: redactSecrets(turn.content) })),
  };
  const flavor = flavorOf(input);
  const reviewing = input.role === "review";
  // The agent works on the files as they will be once staged edits apply: a
  // follow-up (a test fix, answered notes) that edited the applied text
  // instead would silently drop the change it follows up on.
  const appliedFiles = Object.fromEntries(input.files.map((f) => [f.path, f.content]));
  const appliedFileMap = sanitizeFileMap(appliedFiles);
  const baseFileMap = sanitizeFileMap(
    overlayEdits(
      appliedFiles,
      (input.pendingEdits ?? []).filter((e) => e.status === "pending"),
    ),
  );
  const fileMap = applyStackMemory(baseFileMap);
  const mentioned = parseMentions(input.instruction, fileMap);
  const auto = input.focusPaths?.length
    ? input.focusPaths
    : autoContextPaths({
        activePath: input.activePath ?? null,
        openTabs: input.openTabs ?? [],
        recentPaths: input.recentPaths ?? [],
        mentioned,
        extra: isUiTask(input.instruction)
          ? nearestUiFiles(fileMap, input.instruction, input.activePath ?? null, 3)
          : [],
      });
  const entries = Object.entries(fileMap).map(([path, content]) => ({ path, content }));
  const first = [...mentioned, ...auto];
  const files = reviewing ? {} : pickLoopFiles(entries, first);
  // Too large to send, or to fit here: never written, since an edit on a missing file would replace it.
  const leftOut = reviewing
    ? []
    : [
        ...new Set([
          ...(input.leftOut ?? []),
          ...entries.map((e) => e.path).filter((path) => files[path] === undefined),
        ]),
      ];
  const phase = resolveAgentPhase(input.mode, input.phase);
  const requirePlan = (input.mode === "composer" || Boolean(flavor)) && phase !== "skip";
  const approved = input.approvedPlan?.length ? input.approvedPlan : [];
  /** A run handed to the tab for when this turn ends; replaces the verify run. */
  let browserRun: { script: string } | undefined;
  /** Set when a script names a host outside the registries and nobody has allowed that card. */
  let sandboxHold: SandboxApproval | undefined;
  /** The agent's own last sandbox run: the verify step reuses it when the edits have not changed since. */
  let lastRun:
    | { script: string; editsKey: string; result: { text: string; passed: boolean; ran: boolean } }
    | undefined;
  /** The hosts the person linked to, the only ones `web_fetch` reads (`web.ts`), and the pages read so far. */
  const linkedHosts = pastedHosts([
    input.instruction,
    ...input.history.filter((turn) => turn.role === "user").map((turn) => turn.content),
  ]);
  let fetches = 0;
  /** The turn's calls, so a stuck model is told it is repeating itself (`guards.ts`). */
  const repeats = new RepeatGuard();
  /** Bumped by every call that stages an edit: a read after one is a new read. */
  let editCalls = 0;
  /** run_script calls made before any edit. Two of those end the turn instead of spending it. */
  let scriptsWithoutEdits = 0;
  // A server turn wraps up before the function's time limit (turn-budget.ts); one in the browser has none.
  // Reaching the deadline cuts off the step in flight, and the turn ends with what it staged.
  const deadline = cfg.deadline ?? null;
  const timeUp = new AbortController();
  const timer =
    deadline === null ? null : setTimeout(() => timeUp.abort(), Math.max(0, deadline - Date.now()));
  const stepSignal =
    deadline === null ? signal : signal ? AbortSignal.any([signal, timeUp.signal]) : timeUp.signal;
  const original = Object.fromEntries(input.files.map((file) => [file.path, file.content]));
  const waited = new Set((input.pendingEdits ?? []).map((edit) => edit.path));
  const merged = (edits: ProposedEdit[]) => mergeEdits(edits, original, waited);
  /** Took back a change that waited. One that waited has the real text of a file, and what the turn wrote has not. */
  const isTakenBack = (edit: ProposedEdit) =>
    takesBack(edit, original) ||
    (waited.has(edit.path) &&
      takesBack({ ...edit, oldText: redactSecrets(edit.oldText, edit.path) }, original));
  const editsKeyOf = (edits: ProposedEdit[]) =>
    JSON.stringify(merged(edits).map((e) => [e.path, e.newText, Boolean(e.deleted)]));
  const reviewTally = { kept: 0, dropped: 0 };
  // The compiler sees the whole project, not just the files in the prompt (some
  // clipped to fit): the files as sent, with what this run has staged since.
  const sent = { ...files };
  const project = () => {
    const view = { ...fileMap };
    for (const [path, text] of Object.entries(ctx.files))
      if (text !== sent[path]) view[path] = text;
    return view;
  };
  const ask = host.askCode ?? (host.language ? askInProcess(host.language) : undefined);
  const intel: ToolContext["intel"] =
    ask && !reviewing
      ? async (question) => {
          const view = project();
          const found = await ask(view, question);
          return "unavailable" in found ? found.unavailable : { answer: found.answer, files: view };
        }
      : undefined;
  /** The compiler's answer to "where else is this used", for the recap, when an edit touched TypeScript. */
  const recapUses = async (edits: ProposedEdit[]): Promise<UsedIn | undefined> => {
    const names = recapNames(edits);
    if (!intel || !names.length || !edits.some((e) => isTsPath(e.path))) return undefined;
    const found = await intel({
      kind: "elsewhere",
      names,
      skip: [...new Set(edits.map((e) => e.path))],
    });
    if (typeof found === "string") return undefined;
    return (path, symbol) =>
      found.answer[names.findIndex((n) => n.path === path && n.name === symbol)] ?? null;
  };
  const ctx: ToolContext = {
    files,
    edits: (input.pendingEdits ?? []).map((edit) => ({ ...edit, notes: [...(edit.notes ?? [])] })),
    plan: approved,
    requirePlan,
    loadParse: parseLoader(host),
    intel,
    phase,
    mode: input.mode,
    role: input.role,
    reviewTally,
    leftOut: new Set(leftOut),
    outputs: new OutputStore(),
    // Someone is there to answer a question: not a background run, and not a review.
    canAsk: !input.unattended && !reviewing,
    // The project's skills: named in the prompt, their steps loaded when a task needs them.
    skills: reviewing ? [] : projectSkills(fileMap),
    // A follow-up on a change is held to the skills it was made under: their checks still run.
    loadedSkills: reviewing
      ? []
      : (input.skillsInRun ?? []).filter(
          (path, i, all) =>
            all.indexOf(path) === i && isSkillPath(path) && fileMap[path] !== undefined,
        ),
    // Pages on the sites the person linked to in this thread, a few a turn.
    webFetch:
      host.webFetch && cfg.executionPolicy?.allowExternalNetwork !== false
        ? async (url: string) => {
            // A page it may not read costs nothing from the turn's few.
            const checked = checkWebUrl(url, linkedHosts);
            if ("error" in checked) return checked.error;
            if (fetches >= MAX_FETCHES)
              return `This turn has read ${MAX_FETCHES} pages, as many as it may. Go on with what they said.`;
            fetches += 1;
            emit({ type: "status", text: `Reading ${url.slice(0, 80)}…` });
            return host.webFetch!(url, linkedHosts, stepSignal);
          }
        : undefined,
    // Only a request with a known owner may run code: the allowance is per
    // account, and an unattributed run cannot be counted or capped.
    runScript:
      cfg.userId && host.runScript && cfg.executionPolicy?.allowScripts !== false
        ? async (script: string) => {
            const runFiles = sanitizeFileMap(overlayEdits(baseFileMap, ctx.edits));
            const ask = sandboxAsk(runFiles, script);
            if (ask && cfg.executionPolicy?.allowExternalNetwork === false) {
              return {
                text: "Blocked by this project's execution policy: external network access is disabled.",
                passed: false,
                ran: false,
              };
            }
            const approvalId = ask ? scriptApprovalFor(input, script, ask.hosts) : undefined;
            const hold = async () => {
              if (
                !input.unattended &&
                !input.agentId &&
                !input.role &&
                !input.workers?.length &&
                input.mode === "composer"
              )
                sandboxHold ??=
                  (await sandboxApprovalFor(runFiles, script, input.projectId ?? null)) ??
                  undefined;
            };
            // No card, no run. An unattended turn has nobody to show the card to, so it stops here too.
            if (ask && !approvalId) {
              await hold();
              return {
                text: `Needs approval before it runs: \`${script}\` would reach ${ask.hosts.join(", ")}, outside the package registries. The script is \`${ask.body}\`. It does not run until the person allows that card.`,
                passed: false,
                ran: false,
              };
            }
            const allowed = host.replaying?.() ? null : runAllowance(deadline);
            if (allowed === 0) {
              emit({ type: "status", text: `Could not run ${script}` });
              return { text: noTimeToRunText(script), passed: false, ran: false };
            }
            const result = await host.runScript!(
              cfg.userId!,
              runFiles,
              script,
              stepSignal,
              allowed ?? undefined,
              approvalId,
              input.projectId ?? null,
              merged(ctx.edits),
            );
            if (ask && approvalId && !result.ran && result.text.includes(APPROVAL_EXPIRED))
              await hold();
            emit({
              type: "status",
              text: !result.ran
                ? `Could not run ${script}`
                : result.passed
                  ? `Ran ${script} · passed`
                  : `Ran ${script} · failed`,
            });
            const outcome = {
              text: result.text,
              passed: result.passed,
              ran: result.ran,
              ...(result.full ? { full: result.full } : {}),
            };
            lastRun = { script, editsKey: editsKeyOf(ctx.edits), result: outcome };
            return outcome;
          }
        : undefined,
    // Free and instant when the tab can run it; the sandbox (if any) takes what it cannot.
    // Not while planning: a plan turn ends waiting for Build it, not for a run.
    handOff:
      input.browserRuns &&
      phase !== "plan" &&
      cfg.executionPolicy?.allowScripts !== false &&
      cfg.executionPolicy?.allowExternalNetwork !== false
        ? (script: string) => {
            if (browserRun)
              return browserRun.script === script ? alreadyScheduledText(script) : null;
            if (!canHandOff({ ...fileMap, ...ctx.files }, script, input.browserRuns)) return null;
            browserRun = { script };
            emit({ type: "status", text: `npm run ${script} will run in your browser` });
            return handoffToolText(script);
          }
        : undefined,
  };
  const writes = holdWrites(Boolean(ctx.canAsk));
  let mcpNote = "";
  if (!reviewing && host.mcp && cfg.executionPolicy?.allowMcp !== false) {
    try {
      const mcp = await host.mcp(cfg.userId, fileMap);
      const call = mcp.call;
      if (call) {
        mcpNote = mcp.note;
        ctx.mcpCall = async (server, tool, args) => {
          const outcome = await call(server, tool, args);
          return "write" in outcome ? writes.hold(outcome.write) : outcome.text;
        };
      } else if (mcp.note) {
        mcpNote = mcp.note;
      }
    } catch {
      // MCP is optional. A missing table or a server that does not answer must not stop the turn.
    }
  }
  const traces: ToolTrace[] = [];
  const rules = findRules(fileMap)?.text ?? null;

  if (input.mode === "inline") {
    if (timer) clearTimeout(timer);
    return runInline(cfg, input, files, signal, host);
  }

  if (flavor) {
    emit({ type: "status", text: `ACP session/new · ${flavor.name}` });
  }

  const lessons = reviewing ? "" : lessonsForPrompt(fileMap[LESSONS_PATH] ?? "").slice(0, 2000);
  const standing = reviewing
    ? ""
    : standingForPrompt((input.standing ?? []).map((line, i) => ({ id: String(i), line }))).slice(
        0,
        2000,
      );
  const refused = refusalsForPrompt(input.refusals ?? []).slice(0, 2000);
  const kept = refusalsForPrompt(input.kept ?? []).slice(0, 2000);
  const here = formatSpot(input.spot);
  // Rules for some files only (.aperture/rules): those for the files this turn starts on now,
  // the rest when the agent reads or edits a file they are for.
  const ruleLoader = new RuleLoader(fileMap);
  const scoped = reviewing
    ? ""
    : ruleLoader.initial(
        [
          input.activePath ?? "",
          input.selection?.path ?? "",
          ...mentioned,
          ...(input.focusPaths ?? []),
          ...(input.pendingEdits ?? [])
            .filter((edit) => edit.status === "pending")
            .map((edit) => edit.path),
        ].filter(Boolean),
      );
  const sys = reviewing
    ? [
        "You are Aperture, reviewing a staged diff. Base findings on the diff. Project notes are background only.",
        "Call note_diff only for a real bug. Each call needs bug and confidence from 0 to 1. A note is kept only when bug is true and confidence is at least 0.8.",
        "If nothing is wrong, say so and call nothing.",
        refused ? `The user already refused these. Do not note them again:\n${refused}` : "",
      ]
        .filter(Boolean)
        .join("\n\n")
    : [
        systemPrompt(input.mode, rules, flavor?.kind ?? null, phase, input.role),
        input.projectId && !input.unattended && phase !== "plan"
          ? "If you discovered a reusable architecture decision or convention supported by project files, optionally add one plain line prefixed 'Architecture decision:' or 'Project convention:' to your final reply. Describe only an established choice, without secrets, code, commands or permission requests. The user decides whether to save it."
          : "",
        scoped,
        skillsIndex(ctx.skills ?? []),
        carriedSkillsLine(ctx.skills ?? [], ctx.loadedSkills ?? []),
        standing ? `Rules for every project. Follow them:\n${standing}` : "",
        lessons ? `Lessons from earlier turns in this project. Follow them:\n${lessons}` : "",
        refused ? `The user already refused these. Do not propose them again:\n${refused}` : "",
        kept ? `The user kept these. Prefer this shape of change:\n${kept}` : "",
        here,
      ]
        .filter(Boolean)
        .join("\n\n");
  // Staged edits hold the real text (the browser restores redacted lines), so a review sees them redacted.
  const shownEdits = ctx.edits.map((edit) => ({
    ...edit,
    oldText: redactSecrets(edit.oldText, edit.path),
    newText: redactSecrets(edit.newText, edit.path),
  }));
  const userCtx = reviewing
    ? [reviewContext(shownEdits), input.userMove ?? ""].filter(Boolean).join("\n\n")
    : [buildContextMessage(input, files, leftOut), mcpNote].filter(Boolean).join("\n\n");
  // Keep the reference block out of the debug copy of the user's prompt.
  const context = withProjectContext(userCtx, cfg.projectContext);
  let messages: ChatMessage[] = [
    {
      role: "system",
      content: sys,
      cache: true,
      // Enterprise: Aperture's own rules, without the project's rules, skills and lessons.
      spec: `${systemPrompt(input.mode, null, flavor?.kind ?? null, phase, input.role)}\n\n${PrivacyModePolicy.AGENT_RULE}`,
    },
    { role: "user", content: context, cache: true },
  ];

  if (!reviewing) {
    for (const turn of input.history) {
      messages.push({
        role: turn.role,
        content: turn.content,
        ...(turn.role === "user" && turn.typed ? { spec: true as const } : {}),
      });
    }
  }
  messages.push({
    role: "user",
    content: input.instruction,
    cache: true,
    ...(input.typed ? { spec: input.typed } : {}),
    ...(input.images?.length ? { images: input.images } : {}),
  });

  let planNudged = false;
  let verifyRuns = 0;
  /** Staged edits as of the last verify run, to tell a real fix from a shrug. */
  let lastVerifiedEdits = "";
  let verify: VerifyReport | undefined;
  /** The checks of the skills loaded this turn, as they last ran (`skill-checks.ts`). */
  let skillResults: SkillCheckResult[] | undefined;
  let checkedInTurn = false;
  const maxSteps = reviewing ? 1 : phase === "build" ? MAX_BUILD_STEPS : MAX_PLAN_STEPS;
  const userBlob = `${userCtx}\n\n${input.instruction}`;

  let completedModelStep = false;
  /** What the person must be told about how this reply was made. */
  const notes = new Set<string>();
  /** The model's last reply lost its end to the length limit. */
  let cut = false;
  const succeed = async (
    body: {
      text: string;
      traces: ToolTrace[];
      edits: ProposedEdit[];
      plan?: PlanEntry[];
      awaitingBuild?: boolean;
      incomplete?: boolean;
      question?: AgentQuestion;
      sandboxApproval?: SandboxApproval;
    },
    steps: number,
  ): Promise<AgentResult> => {
    const edits = body.edits.filter((edit) => !isTakenBack(edit));
    const back = body.edits.filter(isTakenBack).map((edit) => edit.path);
    // The recap describes this turn's change; a follow-up that changed nothing (a browser run's report) has none.
    const changed = edits.some(
      (e) => !(input.pendingEdits ?? []).some((p) => p.id === e.id && p.newText === e.newText),
    );
    const recap = !body.awaitingBuild && phase !== "plan" && changed;
    // Loading the compiler for the recap can take a moment: say so first.
    if (recap) emit({ type: "status", text: "Verifying…" });
    const usedIn = recap ? await recapUses(edits).catch(() => undefined) : undefined;
    const text = recap
      ? appendVerify(body.text, edits, ctx.files, body.plan ?? ctx.plan, ctx.parse, usedIn)
      : body.text;
    const line =
      verify?.script && verify.status === "passed"
        ? verifiedLine(verify.script)
        : verify?.script && verify.status === "failed"
          ? failedLine(verify.script, verify.preexisting)
          : "";
    const skillLines = skillResults ? skillCheckLines(skillResults).join("\n") : "";
    const verifiedText = [
      text,
      back.length > 0 &&
        `Taken back: ${back.slice(0, 8).join(", ")}${back.length > 8 ? ", …" : ""}`,
      cut && !body.incomplete ? CUT_OFF : "",
      line,
      skillLines,
      writes.lines(),
      ...notes,
    ]
      .filter(Boolean)
      .join("\n\n");
    if (skillResults?.length)
      verify = {
        ...(verify ?? { script: null, status: "not_run", detail: "No project check ran." }),
        skills: skillResults,
      };
    const debug = packDebug(input, cfg.provider, sys, userBlob, verifiedText, steps);
    const receipt =
      !input.agentId && !signal?.aborted
        ? receiptForCompletedContext(
            memoryReceipt,
            input.projectId,
            cfg.projectContext,
            completedModelStep,
          )
        : undefined;
    const extra = {
      ...(sandboxHold ? { sandboxApproval: sandboxHold } : {}),
      ...(receipt ? { memoryReceipt: receipt } : {}),
      ...(debug ? { debug } : {}),
      ...(verify ? { verify } : {}),
      ...(browserRun ? { browserRun } : {}),
      ...(writes.calls.length > 0 ? { mcpCalls: writes.calls } : {}),
      ...(ruleLoader.loaded.length > 0 ? { rules: [...ruleLoader.loaded] } : {}),
      ...(ctx.loadedSkills?.length ? { skills: [...ctx.loadedSkills] } : {}),
    };
    emit({ type: "done", ...body, text: verifiedText, ...extra });
    return { ok: true, ...body, text: verifiedText, ...extra };
  };

  /** Steps started so far, for the debug panel when the turn ends early. */
  let stepsTaken = 0;
  /** Ends a turn cut short by the step limit or the time limit, keeping what it staged. */
  const stopEarly = async (why: "steps" | "time", steps: number): Promise<AgentResult> => {
    const staged = merged(ctx.edits);
    const awaitingBuild = phase === "plan" && ctx.plan.length > 0;
    const text = awaitingBuild
      ? planReadyText(undefined)
      : why === "time"
        ? outOfTimeText(staged.length)
        : staged.length > 0
          ? "Stopped after the tool-call limit. Review the staged edits."
          : "Stopped after the tool-call limit. Nothing was staged.";
    return await succeed(
      {
        text,
        traces,
        edits: awaitingBuild ? [] : staged,
        plan: ctx.plan,
        awaitingBuild,
        incomplete: true,
      },
      steps,
    );
  };

  /** The loaded skills' checks, but `skip`, the script the project's own check runs (`skill-checks.ts`). */
  const skillChecksNow = (skip: string | null) =>
    skillChecksFor(ctx.skills ?? [], ctx.loadedSkills ?? [], runnableScripts(ctx.files), skip);
  /** Said, not run: no runner here, or the tab runs this turn's check. */
  const skillChecksNotRun = (checks: ReturnType<typeof skillChecksNow>): SkillCheckResult[] => [
    ...checks.run.map((check) => ({
      ...check,
      status: "not_run" as const,
      detail: "Running is not available for this request.",
    })),
    ...checks.missing.map(missingResult),
  ];
  /** Runs them on the staged edits: the first failure's fix prompt, null when none failed, undefined when stopped. */
  const runSkillChecks = async (
    checks: ReturnType<typeof skillChecksNow>,
    editsKey: string,
  ): Promise<string | null | undefined> => {
    const results: SkillCheckResult[] = [];
    let fix: string | null = null;
    for (const check of checks.run) {
      if (signal?.aborted) return undefined;
      // The agent just ran this script on these very edits: that run is the check.
      const fresh =
        lastRun?.script === check.script && lastRun.editsKey === editsKey && lastRun.result.ran;
      if (!fresh)
        emit({ type: "status", text: `Checking skill ${check.skill} with ${check.script}…` });
      const run = fresh ? lastRun!.result : await ctx.runScript!(check.script);
      const result = skillCheckResult(check, run);
      results.push(result);
      if (result.status === "failed" && !fix) fix = skillFixPrompt(check, run.text);
      if (sandboxHold) break;
    }
    skillResults = [...results, ...checks.missing.map(missingResult)];
    return fix;
  };
  /** The scripts that ran without the edits this turn. The files they ran on stay the same. */
  const ranBefore = new Map<string, ScriptOutcome | null>();
  /** The same script on the project without the edits, once a turn. Null: not here, or no time left. */
  const runBefore = async (script: string): Promise<ScriptOutcome | null> => {
    const known = ranBefore.get(script);
    if (known !== undefined) return known;
    const files = appliedFileMap;
    const allowed = runAllowance(deadline);
    let before: ScriptOutcome | null = null;
    // A script a person has to allow was allowed for one run, with the edits.
    if (
      !stepSignal?.aborted &&
      runnableScripts(files).includes(script) &&
      !sandboxAsk(files, script) &&
      allowed !== 0
    ) {
      emit({ type: "status", text: `Checking whether ${script} failed before…` });
      before = await host.runScript!(
        cfg.userId!,
        files,
        script,
        stepSignal,
        // Half of what is left: a new failure still has to be fixed after this.
        allowed === null ? undefined : Math.floor(allowed / 2),
        undefined,
        input.projectId ?? null,
        [],
        "baseline",
      );
    }
    ranBefore.set(script, before);
    return before;
  };
  /** The task in the person's own words, and the plan a Build follows. */
  const taskText = [
    input.instruction,
    // "Build it" says nothing of its own: the task is the message the plan was made for.
    ...(input.approvedPlan?.length
      ? [
          input.history.filter((turn) => turn.role === "user").at(-1)?.content ?? "",
          ...input.approvedPlan.map((entry) => entry.content),
        ]
      : []),
  ].join("\n");
  /**
   * The project's own check and the loaded skills' checks on the edits as
   * staged now, under one bound (`shouldAutoVerify`): at most two runs, the
   * second only after the edits changed, and after a failure one without them.
   * Leaves `verify` and `skillResults` saying what ran, or why not. Returns the first failure's fix prompt on
   * the first run (the one try to fix), else null; undefined when stopped.
   */
  const checkStaged = async (staged: ProposedEdit[]): Promise<string | null | undefined> => {
    if (phase === "plan" || staged.length === 0) return null;
    const verifyScript = chooseVerifyScript(ctx.files);
    const editsKey = editsKeyOf(ctx.edits);
    // A loaded skill's checks run with the project's own; one package.json lacks cannot pass.
    const fromSkills = skillChecksNow(verifyScript);
    const wantsSkillChecks = fromSkills.run.length + fromSkills.missing.length > 0;
    if (wantsSkillChecks && (!ctx.runScript || browserRun))
      skillResults = skillChecksNotRun(fromSkills);
    // The tab runs the agent's own check when this turn ends and reports back: no second run here.
    if (browserRun) return null;
    if (!verifyScript || !ctx.runScript)
      verify = notRunReport({ script: verifyScript, hasRunner: Boolean(ctx.runScript) });
    const run =
      shouldAutoVerify({
        phase,
        editCount: staged.length,
        hasRunner: Boolean(ctx.runScript),
        runs: verifyRuns,
        editedSinceLastRun: editsKey !== lastVerifiedEdits,
        script: verifyScript ?? fromSkills.run[0]?.script ?? null,
      }) &&
      ctx.runScript &&
      (verifyScript || wantsSkillChecks);
    if (!run) {
      if (wantsSkillChecks && skillResults === undefined)
        skillResults = skillChecksNotRun(fromSkills);
      return null;
    }
    verifyRuns += 1;
    lastVerifiedEdits = editsKey;
    let fix: string | null = null;
    if (verifyScript) {
      // The agent just ran this script on these very edits: that run is the check.
      const fresh =
        lastRun?.script === verifyScript && lastRun.editsKey === editsKey && lastRun.result.ran;
      if (!fresh) emit({ type: "status", text: `Checking with ${verifyScript}…` });
      const check = fresh ? lastRun!.result : await ctx.runScript!(verifyScript);
      if (signal?.aborted) return undefined;
      verify = reportFromRun(verifyScript, check, verifyRuns);
      // A run that never started is reported, not "fixed".
      if (verify.status === "failed") {
        // A skill's own required script is de-duplicated below; it must still pass.
        const skillRequired = skillChecksNow(null).run.some((c) => c.script === verifyScript);
        const runFiles = sanitizeFileMap(overlayEdits(baseFileMap, ctx.edits));
        const stagedFiles = sanitizeFileMap(overlayEdits(appliedFiles, staged));
        const exactSnapshot = [
          ...new Set([...Object.keys(stagedFiles), ...Object.keys(runFiles)]),
        ].every((path) => stagedFiles[path] === runFiles[path]);
        const body = scriptBody(runFiles, verifyScript);
        const delta = [...new Set([...Object.keys(appliedFileMap), ...Object.keys(runFiles)])]
          .filter((path) => appliedFileMap[path] !== runFiles[path])
          .map((path) => ({
            path,
            oldText: appliedFileMap[path] ?? "",
            newText: runFiles[path] ?? "",
            deleted: runFiles[path] === undefined,
          }));
        // Compare the same script on the actual applied snapshot, not pending edits. No second
        // run for approval-required scripts, missing files, changed test machinery or incomplete output.
        const canCompare =
          !skillRequired &&
          !input.leftOut?.length &&
          exactSnapshot &&
          body !== null &&
          body === scriptBody(appliedFileMap, verifyScript) &&
          comparableScript(body, runFiles["package.json"] ?? "", verifyScript) &&
          delta.length > 0 &&
          comparableEdits(delta) &&
          comparableFailure(check, verifyScript) &&
          !sandboxAsk(runFiles, verifyScript);
        const before = canCompare ? await runBefore(verifyScript) : null;
        if (signal?.aborted) return undefined;
        const blame =
          before?.ran && !stepSignal?.aborted ? blameFor(check, before, delta) : undefined;
        const asked = blame?.kind === "old" ? askedFor(taskText, blame.failures) : [];
        if (blame?.kind === "old" && !asked.length) verify = { ...verify, preexisting: true };
        else if (blame?.kind === "old")
          fix = fixPrompt(verifyScript, check.text, { kind: "old", failures: asked });
        else fix = fixPrompt(verifyScript, check.text, blame);
      }
    }
    if (sandboxHold) return null;
    if (wantsSkillChecks) {
      const skillFix = await runSkillChecks(fromSkills, editsKey);
      if (skillFix === undefined) return undefined;
      fix ??= skillFix;
    }
    return fix && verifyRuns === 1 && !sandboxHold ? fix : null;
  };

  try {
    for (let step = 0; step < maxSteps; step++) {
      if (signal?.aborted) return { ok: false, error: "Stopped." };
      const left = host.replaying?.() ? null : timeLeft(deadline);
      if (left !== null && left < MIN_STEP_MS) return await stopEarly("time", step);
      stepsTaken = step + 1;
      const hasPlan = ctx.plan.length > 0;
      const kind = input.role === "review" ? "review" : toolKindFor(input.mode, phase);
      emit({
        type: "status",
        text:
          (reviewing
            ? "Reviewing…"
            : step === 0
              ? phase === "plan" && input.mode === "composer"
                ? "Planning…"
                : phase === "build"
                  ? "Building…"
                  : "Reading the index…"
              : "Continuing…") +
          (step === 0 && input.compacted ? ` · thread memory (${input.compacted})` : ""),
      });
      messages = compactLoopMessages(messages);
      const completion = await host.completeStreaming(
        cfg,
        messages,
        true,
        (delta) => emit({ type: "text", delta }),
        stepSignal,
        toolsForStep(kind),
      );
      completedModelStep = true;
      cut = completion.cut === true;
      if (completion.note) notes.add(completion.note);
      // Any more are left out: the model sees which ones ran, and can ask again.
      const calls = (completion.tool_calls ?? []).slice(0, MAX_CALLS);
      const callNames = calls.map((c) => c.function.name);
      const said: ChatMessage = {
        role: "assistant",
        spec: true,
        content: completion.content ?? "",
        ...(completion.blocks && { blocks: completion.blocks }),
      };

      if (calls.length === 0) {
        if (reviewing) {
          return await succeed(
            {
              text: withReviewLine(completion.content ?? "", reviewTally.kept, reviewTally.dropped),
              traces,
              edits: merged(ctx.edits),
              plan: ctx.plan,
            },
            step + 1,
          );
        }
        if (phase === "plan" && requirePlan && !hasPlan && !planNudged) {
          planNudged = true;
          messages.push(said);
          messages.push({
            role: "user",
            content:
              "Before you finish, call set_plan with the steps you will take. Then stop and wait for Build it.",
            spec: true,
          });
          continue;
        }
        if (shouldAwaitBuild(phase, hasPlan, [])) {
          return await succeed(
            {
              text: planReadyText(completion.content),
              traces,
              edits: [],
              plan: ctx.plan,
              awaitingBuild: true,
            },
            step + 1,
          );
        }
        const staged = merged(ctx.edits);
        const fix = await checkStaged(staged);
        if (fix === undefined) return { ok: false, error: "Stopped." };
        // Only a real failure of the edits is worth a fix. Hand it back as
        // this turn's task, once, before the person ever sees the diff.
        if (fix) {
          messages.push(said);
          messages.push({ role: "user", content: fix });
          continue;
        }
        const silence = cut
          ? ""
          : staged.length > 0
            ? "Done."
            : "The model ended its turn without an answer. Send the task again, or pick another model.";
        const text = completion.content.trim() || silence;
        return await succeed({ text, traces, edits: staged, plan: ctx.plan }, step + 1);
      }

      const parsed = calls.map(parseCall);
      const torn = parsed.some((call) => call.torn);
      messages.push({
        ...said,
        // A provider refuses a conversation with half a JSON object in it.
        tool_calls: calls.map((call, i) =>
          parsed[i]!.torn ? { ...call, function: { ...call.function, arguments: "{}" } } : call,
        ),
      });

      const editResults: string[] = [];
      for (const batch of partitionCalls(parsed)) {
        const parallel = batch.length > 1;
        if (parallel) emit({ type: "status", text: `Reading ${batch.length} files…` });

        const runOne = async (call: (typeof parsed)[number]) => {
          const started = Date.now();
          if (call.torn) return { call, result: TORN_CALL, ms: 0 };
          // The same read, nothing staged since: the same answer, and a nudge to move on.
          const state = String(editCalls);
          const repeated = repeats.before(call.name, call.args, state);
          let result =
            repeated ??
            repeats.after(
              call.name,
              call.args,
              state,
              await withTimeLimit(call.name, executeTool(call.name, call.args, ctx)),
            );
          if (EDIT_TOOLS.has(call.name)) editCalls += 1;
          if (
            !repeated &&
            !reviewing &&
            (call.name === "read_file" || call.name === "propose_edit")
          ) {
            const path = safeRelPath(String(call.args.path ?? "")) ?? "";
            const reached =
              call.name === "read_file"
                ? !result.startsWith("File not found")
                : result.startsWith("Edit staged");
            if (path && reached)
              result += ruleLoader.forPath(path, call.name === "read_file" ? "read" : "edit");
          }
          return { call, result, ms: Date.now() - started };
        };
        // Reads fan out; anything that mutates or bills is in a batch of its own, so it stays strictly ordered.
        const outcomes = await runBatch(
          batch,
          runOne,
          () => Boolean(signal?.aborted) || (timeLeft(deadline) ?? 1) <= 0,
        );
        if (!outcomes) {
          if (signal?.aborted) return { ok: false, error: "Stopped." };
          return await stopEarly("time", step + 1);
        }

        for (const outcome of outcomes) {
          const display = acpTraceName(outcome.call.name, flavor?.kind);
          if (!parallel) emit({ type: "status", text: `${display}…` });
          const trace: ToolTrace = {
            id: outcome.call.id,
            name: display,
            args: toPlainArgs(outcome.call.args),
            resultPreview: outcome.result.slice(0, 400),
            ms: outcome.ms,
          };
          traces.push(trace);
          emit({ type: "trace", trace });
          if (outcome.call.name === "set_plan") emit({ type: "plan", entries: ctx.plan });
          const edited =
            outcome.call.name === "propose_edit" ||
            outcome.call.name === "rename_symbol" ||
            outcome.call.name === "move_file" ||
            outcome.call.name === "delete_file";
          if (edited || outcome.call.name === "note_diff")
            emit({ type: "edits", edits: merged(ctx.edits) });
          if (edited) editResults.push(outcome.result);
          messages.push({
            role: "tool",
            tool_call_id: outcome.call.id,
            content: outcome.result,
          });
        }
      }

      // It asked, or a script would leave the registries: the turn ends here. The card is the next move.
      if (ctx.question || sandboxHold) {
        const held = sandboxHold;
        const approvalText = held
          ? `Needs approval before \`npm run ${held.script}\` runs. It would reach ${held.hosts.join(", ")}, outside the package registries.`
          : "";
        return await succeed(
          {
            text: ctx.question ? questionReply(completion.content, ctx.question) : approvalText,
            traces,
            edits: merged(ctx.edits),
            plan: ctx.plan,
            ...(ctx.question ? { question: ctx.question } : {}),
            ...(held ? { sandboxApproval: held } : {}),
          },
          step + 1,
        );
      }
      if (reviewing) {
        return await succeed(
          {
            text: withReviewLine(completion.content ?? "", reviewTally.kept, reviewTally.dropped),
            traces,
            edits: merged(ctx.edits),
            plan: ctx.plan,
          },
          step + 1,
        );
      }
      if (phase !== "plan") {
        const stop = editTurnStop(editResults);
        // A reply that was cut short may have had more to do than the edit that did arrive.
        if (stop === "stop" || (stop === "settle" && !torn && !cut)) {
          const staged = merged(ctx.edits);
          if (stop === "settle" && !checkedInTurn) {
            const prompt = inTurnCheckPrompt(ctx.files, staged);
            if (prompt) {
              checkedInTurn = true;
              emit({ type: "status", text: "A check is red. Fixing it in this turn…" });
              messages.push({ role: "user", content: prompt });
              continue;
            }
          }
          // A clean edit settles the turn, but only after the checks: the project's own, and the
          // loaded skills'. Most turns end here, so this is where checking the work has to happen.
          if (stop === "settle") {
            const fix = await checkStaged(staged);
            if (fix === undefined) return { ok: false, error: "Stopped." };
            if (fix) {
              messages.push({ role: "user", content: fix });
              continue;
            }
          }
          return await succeed(
            {
              text:
                stop === "stop"
                  ? "Not staged. Confidence was below 0.8."
                  : completion.content.trim() || (staged.every(isTakenBack) ? "Done." : "Staged."),
              traces,
              edits: staged,
              plan: ctx.plan,
            },
            step + 1,
          );
        }
      }

      if (ctx.edits.length > 0) scriptsWithoutEdits = 0;
      else if (callNames.includes("run_script")) {
        scriptsWithoutEdits += callNames.filter((name) => name === "run_script").length;
      }
      // A browser run only starts when the turn ends, and a model that keeps
      // re-running tests before it stages anything used to spend the whole budget.
      if (browserRun || scriptsWithoutEdits >= 2) {
        const staged = merged(ctx.edits);
        const text = browserRun
          ? staged.length > 0
            ? "Staged. Tests run in your browser next."
            : "No edit yet. Tests run in your browser on the current files; stage the fix after the result."
          : "Stopped. Stage the change with propose_edit before running the tests again.";
        return await succeed({ text, traces, edits: staged, plan: ctx.plan }, step + 1);
      }

      if (shouldAwaitBuild(phase, ctx.plan.length > 0, callNames)) {
        return await succeed(
          {
            text: planReadyText(completion.content),
            traces,
            edits: [],
            plan: ctx.plan,
            awaitingBuild: true,
          },
          step + 1,
        );
      }
    }

    return await stopEarly("steps", maxSteps);
  } catch (error) {
    if (signal?.aborted) return { ok: false, error: "Stopped." };
    if (timeUp.signal.aborted || error instanceof StepTimeExpired)
      return await stopEarly("time", stepsTaken);
    if (error instanceof ProviderFailure && error.note) notes.add(error.note);
    const message = [failureLine(error, "Agent failed"), ...notes].join("\n\n");
    emit({ type: "error", error: message });
    return { ok: false, error: message, failure: failureOf(error) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runInline(
  cfg: CompletionCfg,
  input: AgentInput,
  files: Record<string, string>,
  signal: AbortSignal | undefined,
  host: LoopHost,
): Promise<AgentResult> {
  const sel = input.selection;
  if (!sel) return { ok: false, error: "Select code first." };
  const file = files[sel.path];
  if (file === undefined)
    return {
      ok: false,
      error: isSecretPath(sel.path)
        ? `${sel.path} holds secrets, so it does not go to a model. Change it by hand.`
        : `Missing file ${sel.path}`,
    };
  // Nothing to look for would make the answer the whole file.
  if (!sel.text) return { ok: false, error: "Select code first." };

  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You rewrite a selected span of code. Return ONLY the replacement code. No markdown fences, no commentary.",
    },
    {
      role: "user",
      content: [
        `File: ${sel.path} L${sel.fromLine}-L${sel.toLine}`,
        `Instruction: ${input.instruction}`,
        "Selected code:",
        sel.text,
        "Surrounding file (for context, do not repeat it):",
        file.slice(0, 6000),
      ].join("\n\n"),
    },
  ];

  try {
    const data = await host.complete(cfg, messages, false, signal);
    // Half a replacement would take the place of the whole selection.
    if (data.cut)
      return {
        ok: false,
        error:
          "The replacement is longer than a reply of this model may be. Select less code, or ask Composer.",
      };
    let text = data.content.trim();
    if (text.startsWith("```")) {
      text = text
        .replace(/^```[a-zA-Z0-9]*\n?/, "")
        .replace(/```$/, "")
        .trim();
    }
    if (!text) return { ok: false, error: "Empty replacement" };
    const applied = applySearchReplace(file, sel.text, text);
    if (!applied.ok) return { ok: false, error: applied.error };
    // On a file with a staged edit, as any follow-up: the change is from the applied text, not from the staged one.
    const waiting = input.pendingEdits?.find((e) => e.status === "pending" && e.path === sel.path);
    const edit: ProposedEdit = {
      id: `inline_${sel.path}`,
      path: sel.path,
      oldText: waiting?.oldText ?? file,
      newText: applied.next,
      description: input.instruction,
      status: "pending",
    };
    const debug = packDebug(
      input,
      cfg.provider,
      "You rewrite a selected span of code. Return ONLY the replacement code. No markdown fences, no commentary.",
      `File: ${sel.path} L${sel.fromLine}-L${sel.toLine}\nInstruction: ${input.instruction}\n\n${sel.text}`,
      text,
      1,
    );
    return {
      ok: true,
      text: ["Inline replacement ready.", data.note].filter(Boolean).join(" "),
      traces: [],
      edits: [edit],
      ...(debug ? { debug } : {}),
    };
  } catch (error) {
    const note = error instanceof ProviderFailure ? error.note : undefined;
    const message = [failureLine(error, "Inline edit failed"), note].filter(Boolean).join(" ");
    return { ok: false, error: message, failure: failureOf(error) };
  }
}
