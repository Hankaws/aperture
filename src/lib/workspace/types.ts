import type { AgentPermission } from "../acp/permission.ts";
import type { BackgroundMemoryReceipt, MemoryContextReceipt } from "../agent/memory-receipt.ts";
import type { AgentQuestion } from "../agent/ask.ts";
import type { RunFigures } from "../agent/figures.ts";
import type { AgentImage } from "../agent/images.ts";
import type { SkillCheckResult } from "../agent/skill-checks.ts";
import type { ModelSource } from "../billing/plans.ts";
export type LanguageId =
  "typescript" | "javascript" | "json" | "markdown" | "python" | "html" | "css" | "text";

export type SymbolKind = "function" | "class" | "method" | "type" | "constant" | "heading";

/** A name a project file declares, for autocomplete. */
export type ProjectSymbol = { path: string; name: string; kind: SymbolKind };

export type DiffNote = {
  id: string;
  excerpt: string;
  type: "eq" | "add" | "del";
  text: string;
  /** 0 to 1. Set by a review pass. A user's own note has none. */
  confidence?: number;
};

export type ProposedEdit = {
  id: string;
  path: string;
  oldText: string;
  newText: string;
  description: string;
  status: "pending" | "applied" | "rejected";
  notes?: DiffNote[];
  /** A review pass has already read this diff. Keep is allowed after that. */
  reviewed?: boolean;
  /** Set when this edit belongs to one composer's copy of the project. */
  copyId?: string;
  /** Applying removes the file at `path` (`newText` is empty): the agent moved it. */
  deleted?: boolean;
  /** The file this new one was, until the agent moved it: what was hidden in it is put back from there (`restoreRedacted`), and what is typed there meanwhile goes along (`fitEdits`). */
  movedFrom?: string;
  /**
   * A finished edit loaded from this browser's saved copy, which keeps only its
   * line counts: its texts are empty. Edits that can still apply are kept whole.
   */
  trimmed?: true;
  stats?: { added: number; removed: number };
};

export type JsonScalar = string | number | boolean | null;

export type ToolTrace = {
  id: string;
  name: string;
  args: Record<string, JsonScalar>;
  resultPreview: string;
  ms: number;
};

export type PlanStatus = "pending" | "in_progress" | "completed";
export type PlanPriority = "high" | "medium" | "low";

export type PlanEntry = {
  id: string;
  content: string;
  status: PlanStatus;
  priority?: PlanPriority;
};

export type ChatRole = "user" | "assistant";

export type AgentDebug = {
  model: string;
  steps: number;
  system: string;
  user: string;
  response: string;
};

/**
 * The agent's own run of the project's checks against its edits: what ran and
 * how it went, or why nothing ran. Never inferred: only a finished run reports
 * "passed" or "failed".
 */
export type VerifyReport = {
  /** The npm script, or null when the project has none worth running. */
  script: string | null;
  status: "passed" | "failed" | "not_run";
  /** One line: what failed, or why nothing ran. */
  detail: string;
  /** With "failed": the script fails the same way without the edits (`sandbox/old-failures.ts`). */
  preexisting?: true;
  /** True when this is the re-run after the agent revised a failing edit. */
  rechecked?: boolean;
  /** The checks of the skills this turn loaded, as they last ran (`agent/skill-checks.ts`). */
  skills?: SkillCheckResult[];
};

/** A package.json script that names a host outside the registries. The sandbox does not run it until this card is allowed. */
export type SandboxApproval = {
  script: string;
  body: string;
  hosts: string[];
  projectId: string | null;
  workspaceHash: string;
  workspacePaths: string[];
};

export type ChatMessage = {
  /** Project that produced this completed reply. Never infer ownership from the open tab. */
  memoryProjectId?: string;
  /** Historical selection metadata; no memory note text. */
  memoryReceipt?: MemoryContextReceipt;
  /** Initial and automatic-fix snapshots when opened from a browser background run. */
  backgroundMemoryReceipts?: BackgroundMemoryReceipt[];
  memorySuggestionState?: "dismissed" | "saved";
  id: string;
  role: ChatRole;
  content: string;
  traces?: ToolTrace[];
  edits?: ProposedEdit[];
  plan?: PlanEntry[];
  status?: string;
  createdAt: number;
  checkpointId?: string;
  agentLabel?: string;
  /** What was asked for, on a reply that no message in the chat asked for: a job's task, the name of a patch. */
  title?: string;
  /** True when Composer posted a plan and is waiting for Build it. */
  awaitingBuild?: boolean;
  debug?: AgentDebug;
  /** On a reply: what its run used, for each model, and how long it took. */
  figures?: RunFigures;
  /** Set when Composer staged edits and checked (or could not check) them. */
  verify?: VerifyReport;
  /** The model a Composer run used, so a follow-up (a test fix) can use the same one. */
  modelSource?: ModelSource;
  /** The one automatic test fix for this change was already sent. */
  autoFixed?: boolean;
  /** Runs handed to the browser so far in this chain of turns, counting this reply's own. */
  browserRunsUsed?: number;
  /** A user-side message the editor sent itself (a test run's result, the automatic fix), not the person. */
  automatic?: boolean;
  /** The person typed this message in Composer's box, all of it (`AgentInput.typed`). */
  typed?: true;
  /** MCP calls from this turn. Writes stay pending until the user confirms. */
  mcpCalls?: McpCall[];
  /** What an outside agent asked to be allowed, and the answers (`acp/permission.ts`). */
  permissions?: AgentPermission[];
  /** Rules from .aperture/rules this turn was given, by path. */
  rules?: string[];
  /** The composer copy this turn is working in, when a second run is open. */
  copyId?: string;
  /** The run this turn belongs to: the request and every turn that answers it (see board.ts). */
  runId?: string;
  /** Set when this turn was saved as a lesson for the next run. */
  lesson?: "up" | "down";
  /** The turn stopped on an error before it finished: no rating, and Retry when `retry` is set. */
  failed?: true;
  /** A tab of this browser is working on this answer (`agent/at-work.ts`). */
  atWork?: true;
  /** What to send again, for a send the person made (not a follow-up the editor chained). */
  retry?: RetrySend;
  /** On a user message: images they attached, such as a screenshot (`agent/images.ts`). Older ones are not saved. */
  images?: AgentImage[];
  /** On a reply: the agent stopped to ask this, with answers to click (`agent/ask.ts`). */
  question?: AgentQuestion;
  /** On a reply: `npm run` would leave the registries. It does not start until this card is allowed. */
  sandboxApproval?: SandboxApproval;
  /** On a reply: skills from .aperture/skills it loaded, by path (`workspace/skills.ts`). */
  skills?: string[];
  /** A slow turn, or a certificate about to expire. Not part of the answer. */
  aside?: string;
  /** On a run's last reply: the person said "Not now" to saving this repeated task as a skill (`skill-draft.ts`). */
  skillHint?: "dismissed";
};

/** The arguments of a send, kept on its failed reply so Retry repeats it exactly. */
export type RetrySend = {
  instruction: string;
  mode: AgentMode;
  source?: ModelSource | null;
  phase?: "plan" | "build" | "skip";
  approvedPlan?: PlanEntry[];
  apiInstruction?: string;
  agentId?: string | null;
  agentLabel?: string | null;
  images?: AgentImage[];
};

export type McpCall = {
  id: string;
  server: string;
  tool: string;
  /** A JSON object, exactly as it is sent. Never cut while it waits for a yes (`mcp/call.ts`). */
  args: string;
  /** `sent`: allowed, and on its way. */
  status: "pending" | "sent" | "done" | "rejected" | "failed";
  result?: string;
};

/** Files as they were before a Composer apply. `null` = the path did not exist. */
export type Checkpoint = {
  id: string;
  createdAt: number;
  label: string;
  messageId: string | null;
  before: Record<string, string | null>;
  /**
   * The same files as the change left them. Where one differs now, that is newer, and Undo
   * keeps it. Missing on a checkpoint saved before this was: Undo writes `before` over it.
   */
  left?: Record<string, string | null>;
  /** Files it renamed or moved, so undoing it gives the old name back to the same file. */
  moved?: [from: string, to: string][];
};

/** One accepted change, so it can be reverted before it is pushed. */
export type LocalCommit = {
  id: string;
  createdAt: number;
  message: string;
  paths: string[];
  before: Record<string, string | null>;
  /** The assistant message this change came from, when there is one. */
  messageId?: string | null;
  /** Edits this commit applied. Revert puts these back, whichever message they are on. */
  editIds?: string[];
  /** Edits of the copies it took the place of. Undo and Revert put these back too. */
  rejectedIds?: string[];
  /** The same files as the commit left them, as in a checkpoint. */
  left?: Record<string, string | null>;
  /** Stamps of `left`. On a commit saved without it, Revert refuses when one no longer fits. */
  after?: Record<string, string | null>;
  /** What the checks said of it when it was applied (`appliedLine`). */
  checked?: string;
};

export type AgentMode = "chat" | "composer" | "inline";
