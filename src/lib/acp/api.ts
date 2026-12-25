import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { acpAgentNames, isAcpKind, type AcpKind } from "./kinds";
import { acpAddInput, acpAnswerInput, idInput } from "@/lib/security/inputs";

export type AgentConnection = {
  id: string;
  name: string;
  kind: AcpKind;
  endpoint: string;
  hasToken: boolean;
  createdAt: string;
};

function asIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return new Date().toISOString();
}

async function cleanEndpoint(raw: string): Promise<string> {
  const { assertAcpResolves } = await import("./endpoint.server");
  return assertAcpResolves(raw);
}

export const listAgents = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<AgentConnection[]> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      name: string;
      kind: string;
      endpoint: string;
      token_enc: string | null;
      created_at: unknown;
    }>`
      select id, name, kind, endpoint, token_enc, created_at
      from user_agents where user_id = ${context.userId}
      order by created_at desc
    `;
    return rows
      .filter((row) => isAcpKind(row.kind))
      .map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind as AcpKind,
        endpoint: row.endpoint,
        hasToken: Boolean(row.token_enc),
        createdAt: asIso(row.created_at),
      }));
  });

export const saveAgent = createServerFn({ method: "POST" })
  .validator(acpAddInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<AgentConnection[]> => {
    const { overLimit } = await import("@/lib/security/rate-limit");
    const busy = await overLimit("settings", context.userId);
    if (busy) throw new Error(busy);
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const { planFor } = await import("@/lib/billing/plan.server");
    if (!(await planFor(context.userId)).acp) {
      throw new Error(`External agents (${acpAgentNames("or")}) are not on this plan.`);
    }
    if (!isAcpKind(data.kind)) throw new Error("Unknown agent kind.");
    const name = data.name.trim().slice(0, 80);
    if (name.length < 2) throw new Error("Name the agent.");
    const endpoint = await cleanEndpoint(data.endpoint);
    const count = await sql<{ n: number }>`
      select count(*)::int as n from user_agents where user_id = ${context.userId}
    `;
    if (Number(count[0]?.n ?? 0) >= 8) {
      throw new Error("Eight agents is the cap. Remove one first.");
    }
    const { encryptSecret } = await import("@/lib/security/secrets.server");
    const token = data.token.trim();
    const tokenEnc = token ? encryptSecret(token) : null;
    const id = `ag_${crypto.randomUUID()}`;
    await sql`
      insert into user_agents (id, user_id, name, kind, endpoint, token_enc)
      values (${id}, ${context.userId}, ${name}, ${data.kind}, ${endpoint}, ${tokenEnc})
    `;
    const rows = await sql<{
      id: string;
      name: string;
      kind: string;
      endpoint: string;
      token_enc: string | null;
      created_at: unknown;
    }>`
      select id, name, kind, endpoint, token_enc, created_at
      from user_agents where user_id = ${context.userId}
      order by created_at desc
    `;
    return rows
      .filter((row) => isAcpKind(row.kind))
      .map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind as AcpKind,
        endpoint: row.endpoint,
        hasToken: Boolean(row.token_enc),
        createdAt: asIso(row.created_at),
      }));
  });

export const deleteAgent = createServerFn({ method: "POST" })
  .validator(idInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<AgentConnection[]> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    await sql`delete from user_agents where id = ${id} and user_id = ${context.userId}`;
    return listAgents();
  });

const ANSWER_MS = 10_000;

/** A person's yes or no to an agent that asked first. Checked as a new run would be. */
export const answerAgent = createServerFn({ method: "POST" })
  .validator(acpAnswerInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const { userId } = context;
    const { overLimit } = await import("@/lib/security/rate-limit");
    const busy = await overLimit("agentAnswers", userId);
    if (busy) return { ok: false, error: busy };
    const { openTicket, sendAnswer, ticketAgent } = await import("./answer.server");
    const ticket = openTicket(data.ticket, { userId, optionId: data.optionId });
    if ("error" in ticket) return { ok: false, error: ticket.error };
    const { loadProjectExecutionPolicy } = await import("@/lib/agent/execution-policy.server");
    const { allowsOpaqueAgent } = await import("@/lib/agent/execution-policy");
    const { planFor } = await import("@/lib/billing/plan.server");
    const policy = await loadProjectExecutionPolicy(userId, ticket.projectId);
    if (!allowsOpaqueAgent(policy) || !(await planFor(userId)).acp)
      return { ok: false, error: "External agents are no longer allowed here. Nothing was sent." };
    const { getSql } = await import("@/lib/db");
    const agent = await ticketAgent(await getSql(), ticket);
    if (!agent) return { ok: false, error: "Agent not found." };
    const { withAccountRunFence } = await import("@/lib/agent/account-run-fence.server");
    return withAccountRunFence(userId, AbortSignal.timeout(ANSWER_MS), (signal) =>
      sendAnswer(agent, ticket, data.optionId, signal),
    );
  });
