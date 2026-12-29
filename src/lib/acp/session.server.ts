import type { AgentInput, AgentResult } from "@/lib/agent/types";
import type { AgentStreamEvent } from "@/lib/agent/events";
import type { Asks } from "./http";
import { builtinById, isBuiltinAgentId } from "./kinds";

export async function runAcpSession(
  input: AgentInput,
  opts: {
    userId: string;
    emit: (event: AgentStreamEvent) => void;
    signal?: AbortSignal;
    /** When the turn must wrap up (turn-budget.ts). */
    deadline?: number;
    /** Someone is watching, and can answer an agent that asks first. */
    canAsk?: boolean;
  },
): Promise<AgentResult & { hosted?: boolean; cents?: number }> {
  const agentId = input.agentId ?? "";
  if (!agentId) return { ok: false, error: "No ACP agent selected." };

  // An external agent is handed the project's files, which Enterprise spec-only mode never sends out.
  if (!isBuiltinAgentId(agentId)) {
    const { PrivacyScope } = await import("@/lib/security/privacy-mode.server");
    const { PrivacyModePolicy } = await import("@/lib/security/privacy-mode");
    if (PrivacyModePolicy.isEnterprise(PrivacyScope.modeFor(input.privacyMode))) {
      return { ok: false, error: PrivacyModePolicy.EXTERNAL_AGENT_REFUSED };
    }
  }

  if (isBuiltinAgentId(agentId)) {
    const builtin = builtinById(agentId);
    opts.emit({ type: "status", text: `ACP session/new · ${builtin?.name ?? "agent"}` });
    const { resolveModel, recordAgentRun, refuseRuns } = await import("@/lib/billing/api");
    const resolved = await resolveModel(opts.userId, input.source);
    if (!resolved.ok) return { ok: false, error: resolved.error };
    const { runComposerStreaming } = await import("@/lib/agent/fanout.server");
    const { result, bills } = await runComposerStreaming(
      input,
      {
        userId: opts.userId,
        provider: resolved.provider,
        apiKey: resolved.apiKey,
        base: resolved.base,
        model: resolved.model,
        hosted: resolved.hosted,
        cents: resolved.cents,
        deadline: opts.deadline,
      },
      opts.emit,
      opts.signal,
      (n) => refuseRuns(opts.userId, resolved, n),
    );
    for (const bill of bills) {
      await recordAgentRun(opts.userId, bill.hosted, bill.cents);
    }
    return { ...result, hosted: resolved.hosted, cents: resolved.cents };
  }

  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const rows = await sql<{ endpoint: string; token_enc: string | null; name: string }>`
    select endpoint, token_enc, name from user_agents where id = ${agentId} and user_id = ${opts.userId}
  `;
  const agent = rows[0];
  if (!agent) return { ok: false, error: "Agent not found." };
  const { decryptSecret } = await import("@/lib/security/secrets.server");
  const token = decryptSecret(agent.token_enc);
  const { runRemoteAcp } = await import("./http");
  const { sealTicket } = await import("./answer.server");
  const { projectWindow } = await import("@/lib/agent/budget.server");
  const deadline = await projectWindow(opts.userId, input.projectId, opts.deadline, true);
  const cutoff = AbortSignal.timeout(Math.max(0, deadline - Date.now()));
  const about = {
    userId: opts.userId,
    agentId,
    projectId: input.projectId ?? null,
    issuedAt: Date.now(),
    until: deadline,
  };
  const asks: Asks | undefined = opts.canAsk
    ? { until: deadline, ticket: (request) => sealTicket({ ...about, ...request }) }
    : undefined;
  const { withAccountRunFence } = await import("@/lib/agent/account-run-fence.server");
  return withAccountRunFence(
    opts.userId,
    opts.signal ? AbortSignal.any([opts.signal, cutoff]) : cutoff,
    (signal, revoked) =>
      runRemoteAcp(
        { endpoint: agent.endpoint, token, name: agent.name },
        input,
        (event) => {
          if (!revoked?.aborted) opts.emit(event);
        },
        { signal, revoked, asks },
      ),
  );
}
