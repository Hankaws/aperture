import { nextFor, ProviderFailure } from "./provider-failure";
import { TURN_COST_CENTS } from "@/lib/billing/cost";
import type { ChatMessage, Completion, EngineId } from "./complete.server";
import type { LoopHost } from "./loop";
import { turnDeadline } from "./turn-budget";
import { isRecord } from "@/lib/guards";

export async function projectWindow(
  userId: string | undefined,
  projectId: string | null | undefined,
  deadline = turnDeadline(),
  remote = false,
  /** Seconds that earlier servers already ran this same job. */
  ran = 0,
) {
  if (!userId || !projectId) return deadline;
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const [row] = await sql<{ seconds: number | null; metered: boolean }>`
    select b.seconds, (b.daily_tokens is not null or b.daily_cents is not null) as metered
    from user_projects p left join project_budgets b on b.project_id=p.id and b.user_id=p.user_id
    where p.id=${projectId} and p.user_id=${userId}`;
  if (!row) throw new Error("Project not found.");
  if (remote && row.metered)
    throw new Error("Remote agents cannot report usage for this project's daily limits.");
  return row.seconds ? Math.min(deadline, Date.now() + (row.seconds - ran) * 1000) : deadline;
}

/** A reply of Claude's goes back as its blocks, which hold its words and calls too. */
const sent = (messages: ChatMessage[]) => messages.map((m) => m.blocks ?? m);

// A single worker may take many steps. Reserve the turn price once and tokens per step.
export function budgetHost(
  host: LoopHost,
  userId: string | undefined,
  projectId: string | null | undefined,
  /** The turn price was already reserved, by an earlier server that ran this same job. */
  charged = false,
): LoopHost {
  if (!userId || !projectId) return host;
  const owner = userId;
  const pid = projectId;
  async function dispatch(
    provider: EngineId,
    prompt: unknown,
    maxOutput: number,
    send: () => Promise<Completion>,
  ) {
    if (provider === "replay") return send();
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const input = Math.ceil(JSON.stringify(prompt).length / 4);
    const reserved = input + maxOutput;
    const cents = charged ? 0 : provider === "custom" ? null : TURN_COST_CENTS[provider];
    const [ticket] = await sql<{ day: string | null }>`
     select reserve_project_call(${owner},${pid},${reserved},${cents})::text as day`.catch(
      (error: unknown) => {
        // The function's own words: this budget cannot price that model.
        if (isRecord(error) && error.code === "P0001")
          throw new ProviderFailure("limit", String(error.message));
        throw error;
      },
    );
    if (!ticket?.day)
      throw new ProviderFailure(
        "limit",
        "Project budget cannot cover this step. Check daily token and cost limits or wait for midnight UTC.",
      );
    let reply: Completion;
    try {
      reply = await send();
    } catch (error) {
      // Only what the provider cannot charge for is refunded. A reply that broke off keeps its reservation.
      if (!nextFor(error).billed) {
        await sql`update project_budgets set used_tokens=used_tokens-${reserved}::bigint,
      used_cents=used_cents-${cents ?? 0}::bigint
      where user_id=${owner} and project_id=${pid} and usage_day=${ticket.day}::date`;
      }
      throw error;
    }
    charged = true;
    const used = reply.usage
      ? Math.ceil(reply.usage.input + reply.usage.output)
      : input + Math.ceil(JSON.stringify(reply).length / 4);
    await sql`update project_budgets set used_tokens=used_tokens+${used - reserved}::bigint
     where user_id=${owner} and project_id=${pid} and usage_day=${ticket.day}::date`;
    return reply;
  }
  return {
    ...host,
    complete: (cfg, msg, use, signal, tools) =>
      dispatch(
        cfg.provider,
        [sent(msg), use ? tools : null],
        cfg.provider === "anthropic" ? 16000 : 1800,
        () => host.complete(cfg, msg, use, signal, tools),
      ),
    completeStreaming: (cfg, msg, use, onText, signal, tools) =>
      dispatch(
        cfg.provider,
        [sent(msg), use ? tools : null],
        cfg.provider === "anthropic" ? 32000 : 1800,
        () => host.completeStreaming(cfg, msg, use, onText, signal, tools),
      ),
  };
}
