/**
 * A person's answer to an outside agent, on its way back. The run that was asked
 * may be on another server than the one that gets the answer, so the card carries
 * what is needed to reach the agent, sealed: nobody can read or change it, or use
 * it for another account.
 */
import type { Sql } from "@/lib/db";
import { operatorCredentialFloor } from "../security/credential-floor.ts";
import { sealText } from "../security/at-rest.ts";
import { decryptSecret, isEncryptedSecret } from "../security/secrets.server.ts";
import type { JsonRpcId } from "./protocol.ts";
import { exchange, rpcError } from "./wire.ts";

export type Ticket = {
  userId: string;
  agentId: string;
  projectId: string | null;
  /** Names the connection and the session. Never the agent's key. */
  headers: Record<string, string>;
  id: JsonRpcId;
  optionIds: string[];
  /** When the run began: what was allowed then and is not now does not count. */
  issuedAt: number;
  until: number;
};

/** Only what was sealed as a ticket opens as one. */
const PURPOSE = "answer-agent";

export function sealTicket(ticket: Ticket): string {
  return sealText(JSON.stringify({ ...ticket, purpose: PURPOSE }));
}

export function openTicket(
  sealed: string,
  { userId, optionId }: { userId: string; optionId: string },
  now = Date.now(),
): Ticket | { error: string } {
  const refused = { error: "This request cannot be answered from here." };
  // An unsealed value comes back as it is, so it could be anything.
  const text = isEncryptedSecret(sealed) ? decryptSecret(sealed) : null;
  if (!text) return refused;
  let ticket: Ticket & { purpose?: string };
  try {
    ticket = JSON.parse(text) as typeof ticket;
  } catch {
    return refused;
  }
  if (ticket.purpose !== PURPOSE || ticket.userId !== userId) return refused;
  if (now >= ticket.until) return { error: "The run is over, so the answer was not sent." };
  return ticket.optionIds.includes(optionId) ? ticket : refused;
}

/** The agent as it is now. One that was removed, or a ticket from before a recovery, gets nothing. */
export async function ticketAgent(sql: Pick<Sql, "query">, ticket: Ticket) {
  const [agent] = await sql.query<{ endpoint: string; token_enc: string | null; name: string }>(
    `select endpoint, token_enc, name from user_agents where id = $1 and user_id = $2
     and aperture_credential_current($3::timestamptz, $4::timestamptz)`,
    [
      ticket.agentId,
      ticket.userId,
      new Date(ticket.issuedAt).toISOString(),
      operatorCredentialFloor(),
    ],
  );
  return agent ?? null;
}

export async function sendAnswer(
  agent: { endpoint: string; token_enc: string | null; name: string },
  ticket: Ticket,
  optionId: string,
  signal?: AbortSignal,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const sent = await exchange(
    { endpoint: agent.endpoint, token: decryptSecret(agent.token_enc), headers: ticket.headers },
    { jsonrpc: "2.0", id: ticket.id, result: { outcome: { outcome: "selected", optionId } } },
    { signal, what: "the answer" },
  );
  // A bridge may refuse in words, under a status that says all is well.
  const no = sent.ok && rpcError(sent.body);
  if (sent.ok && !no) return { ok: true };
  return {
    ok: false,
    error: `${agent.name} ${sent.ok ? `refused the answer: ${no}` : sent.error}`,
  };
}
