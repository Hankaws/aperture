import type { AgentQuestion } from "./ask";
import type { AgentImage } from "./images";
import type { ModelSource } from "@/lib/billing/plans";
import type {
  AgentMode,
  AgentDebug,
  McpCall,
  PlanEntry,
  ProposedEdit,
  SandboxApproval,
  ToolTrace,
  VerifyReport,
} from "@/lib/workspace/types";
import type { AgentPhase } from "./phase";
import type { WorkerRole, WorkerSpec } from "./crew";
import type { BrowserRuns } from "./browser-handoff";
import type { Spot } from "@/lib/workspace/lessons";

export type AgentFile = {
  path: string;
  content: string;
};

export type AgentSelection = {
  path: string;
  text: string;
  fromLine: number;
  toLine: number;
  /** Nothing is selected: this is the line the cursor is in. */
  empty?: boolean;
  /** `text` is only the start of what is selected. */
  cut?: boolean;
};

export type AgentInput = {
  mode: AgentMode;
  instruction: string;
  /** `typed`: the person typed all of it. The editor also sends messages of its own. */
  history: Array<{ role: "user" | "assistant"; content: string; typed?: true }>;
  files: AgentFile[];
  /** Server-owned project context for project-scoped jobs and saved-file expansion. */
  projectId?: string;
  activePath?: string | null;
  selection?: AgentSelection | null;
  openTabs?: string[];
  recentPaths?: string[];
  focusPaths?: string[];
  source?: ModelSource | null;
  /** builtin:claude-code | builtin:codex | builtin:opencode | ag_* */
  agentId?: string | null;
  phase?: AgentPhase;
  approvedPlan?: PlanEntry[];
  workers?: WorkerSpec[];
  role?: WorkerRole;
  pendingEdits?: ProposedEdit[];
  /** When true, the done event includes the redacted prompt + response. */
  debug?: boolean;
  /** How many earlier chat turns were folded into thread memory. */
  compacted?: number;
  /** Rules that follow this account into every project. Not files in the repo. */
  standing?: string[];
  /** Diffs the user skipped or rewrote. The next run must not propose them again. */
  refusals?: string[];
  /** Changes the person applied in this project. The next run prefers them. */
  kept?: string[];
  /** The open file, the cursor line, and the last check or element they clicked. */
  spot?: Spot;
  /** Cursor, a hand edit, and a dismissed note. Short. Not the whole history. */
  userMove?: string;
  /** What the running app reported, in the editor: the live preview's script errors, mapped to files. */
  runtime?: string;
  /** Set when the tab can run scripts in its browser test runner (see browser-handoff.ts). */
  browserRuns?: BrowserRuns;
  /** Project files too large to send: the agent must not write them. */
  leftOut?: string[];
  /** Images the person attached to this turn, such as a screenshot of a broken UI (`images.ts`). */
  images?: AgentImage[];
  /** Nobody is watching this turn (a background run): the agent does not ask, it decides. */
  unattended?: boolean;
  /**
   * `enterprise_spec_only` asks for Enterprise: the model gets only what the person wrote.
   * A deployment locked to Enterprise stays there whatever the request says (`privacy-mode.ts`).
   */
  privacyMode?: "standard" | "enterprise_spec_only";
  /**
   * The part of `instruction` that the person typed. The editor adds to it what it knows of the
   * project, or writes the whole itself (a red check, a page's element): Enterprise sends this alone.
   */
  typed?: string;
  /** Skills an earlier turn of this change loaded, by path: their checks still have to pass (`skill-checks.ts`). */
  skillsInRun?: string[];
  /**
   * One-time server-issued sandbox approvals for the exact project and snapshot.
   * Legacy rows without a token are accepted by the wire schema but never grant access.
   */
  approvedScripts?: Array<{
    script: string;
    hosts: string[];
    projectId: string | null;
    approvalId?: string;
  }>;
};

import type { ModelFigures } from "./figures.ts";
import type { MemoryContextReceipt } from "./memory-receipt.ts";
import type { FailureKind } from "./provider-failure.ts";

/** `figures`: what the run used, from a run that streams nothing (`figures.ts`). */
export type AgentResult = { figures?: ModelFigures[] } & (
  | {
      ok: true;
      text: string;
      traces: ToolTrace[];
      edits: ProposedEdit[];
      plan?: PlanEntry[];
      awaitingBuild?: boolean;
      /** Partial output may be offered for review but cannot unblock a dependent builder. */
      incomplete?: boolean;
      debug?: AgentDebug;
      verify?: VerifyReport;
      /** The script the tab should run in the browser now, then report back as the next turn. */
      browserRun?: { script: string };
      mcpCalls?: McpCall[];
      /** Rules from .aperture/rules this turn was given, by path. */
      rules?: string[];
      /** The agent stopped to ask this; the answer is the next message (`ask.ts`). */
      question?: AgentQuestion;
      /** `npm run` would leave the registries. The card is the only way it starts. */
      sandboxApproval?: SandboxApproval;
      /** Skills from .aperture/skills this turn loaded, by path. */
      skills?: string[];
      /** Metadata only: reference selection for this completed turn. */
      memoryReceipt?: MemoryContextReceipt;
    }
  | {
      ok: false;
      error: string;
      /** What kind of failure ended the run (`provider-failure.ts`). */
      failure?: FailureKind;
    }
);
