import type { AgentPermission } from "../acp/permission.ts";
import type { AgentQuestion } from "./ask.ts";
import type {
  AgentDebug,
  McpCall,
  PlanEntry,
  ProposedEdit,
  SandboxApproval,
  ToolTrace,
  VerifyReport,
} from "../workspace/types.ts";

import type { ModelFigures } from "./figures.ts";
import type { MemoryContextReceipt } from "./memory-receipt.ts";

export type AgentStreamEvent =
  | { type: "status"; text: string }
  | { type: "trace"; trace: ToolTrace }
  | { type: "text"; delta: string }
  | { type: "plan"; entries: PlanEntry[] }
  | { type: "edits"; edits: ProposedEdit[] }
  /** Said the moment it happens, so that a run stopped later still says it. The final text has it too. */
  | { type: "note"; text: string }
  /** What the run has used so far. Said again whenever it changes, for a run that may be stopped. */
  | { type: "figures"; models: ModelFigures[] }
  /** An outside agent waits for a yes or no. Sent again without its ticket once it no longer does. */
  | { type: "permission"; ask: AgentPermission; waitMs?: number }
  | {
      type: "done";
      text: string;
      traces: ToolTrace[];
      edits: ProposedEdit[];
      plan?: PlanEntry[];
      awaitingBuild?: boolean;
      debug?: AgentDebug;
      verify?: VerifyReport;
      browserRun?: { script: string };
      mcpCalls?: McpCall[];
      rules?: string[];
      question?: AgentQuestion;
      sandboxApproval?: SandboxApproval;
      skills?: string[];
      /** Metadata only: reference selection for this completed turn. */
      memoryReceipt?: MemoryContextReceipt;
      /** A slow turn, or a certificate that is about to expire. Not part of the answer. */
      aside?: string;
    }
  | { type: "error"; error: string };
