import { Button } from "@/components/ui/button";
import { confirmMcpCall } from "@/lib/mcp/api";
import { describeArgs, settled } from "@/lib/mcp/call";
import { submitAgent } from "@/lib/agent/run";
import { startOnce } from "@/lib/agent/start-once";
import { inOneTab } from "@/lib/workspace/one-tab";
import { flushWorkspacePersist, useWorkspace } from "@/lib/workspace/store";
import type { McpCall } from "@/lib/workspace/types";

/** A staged MCP write. Nothing runs until Confirm. */
export function McpCallList({ messageId, calls }: { messageId: string; calls: McpCall[] }) {
  const sending = calls.some((call) => call.status === "sent");

  function patch(id: string, next: Partial<McpCall>) {
    const message = useWorkspace.getState().messages.find((row) => row.id === messageId);
    if (!message?.mcpCalls) return;
    useWorkspace.getState().patchMessage(messageId, {
      mcpCalls: message.mcpCalls.map((call) => (call.id === id ? { ...call, ...next } : call)),
    });
  }

  /** Answers a request that still waits. With the project open in two tabs, the first answer counts. */
  function decide(id: string, answer: (call: McpCall) => Promise<void> | void) {
    return inOneTab(`aperture-tool-${messageId}-${id}`, async () => {
      // Takes in what another tab saved, so that an answer given there is known here.
      flushWorkspacePersist();
      const message = useWorkspace.getState().messages.find((row) => row.id === messageId);
      const call = message?.mcpCalls?.find((row) => row.id === id);
      if (call?.status !== "pending") return;
      await answer(call);
      flushWorkspacePersist();
    });
  }

  async function confirm(call: McpCall) {
    const { id, server, tool, args } = call;
    // Before it goes out: neither a reload nor another tab may offer it a second time.
    patch(id, { status: "sent", result: undefined });
    flushWorkspacePersist();
    const { projectId } = useWorkspace.getState();
    const reply = await confirmMcpCall({ data: { server, tool, args, projectId } }).catch(
      () => null,
    );
    patch(id, settled(call, reply));
  }

  const cancel = (call: McpCall) => patch(call.id, { status: "rejected", result: undefined });

  return (
    <ul className="mt-2 space-y-2">
      {calls.map((call) => {
        const waiting = call.status === "pending";
        const args = describeArgs(call.args);
        return (
          <li
            key={call.id}
            className={`rounded-lg border px-3 py-2 ${waiting ? "border-warn/40 bg-warn/5" : "border-border bg-bg"}`}
          >
            {waiting && <p className="text-xs font-medium text-warn">Needs approval</p>}
            <p className="mt-1 font-mono text-[12px] break-words">
              {call.server} / {call.tool}
            </p>
            {/* All of it is above the buttons: in a box that scrolls, the last line could go unseen.
                Once it does scroll, the keyboard has to be able to reach it. */}
            {args.length > 0 && (
              <dl
                tabIndex={waiting ? undefined : 0}
                className={`mt-2 space-y-1.5 rounded-md bg-elevated px-2 py-1.5 font-mono text-xs break-words ${waiting ? "" : "max-h-48 overflow-auto"}`}
              >
                {args.map(({ name, value }, index) => (
                  // Two names can look the same once hidden characters are spelled out.
                  <div key={index}>
                    <dt className="text-muted">{name}</dt>
                    <dd className="border-l border-border pl-2 whitespace-pre-wrap text-fg">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {waiting && (
              <div className="mt-2 flex gap-2">
                <Button size="sm" disabled={sending} onClick={() => void decide(call.id, confirm)}>
                  Confirm
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={sending}
                  onClick={() => void decide(call.id, cancel)}
                >
                  Cancel
                </Button>
              </div>
            )}
            {call.status === "sent" && (
              <p className="shimmer-text mt-2 text-xs text-muted">Waiting for {call.server}…</p>
            )}
            {call.status === "rejected" && (
              <p className="mt-1 text-[12px] text-muted">Cancelled. Nothing ran.</p>
            )}
            {waiting && call.result && (
              <p className="mt-2 text-xs text-pretty text-danger" role="alert">
                {call.result}
              </p>
            )}
            {!waiting && call.result && (
              <pre
                tabIndex={0}
                className="mt-2 max-h-32 overflow-auto font-mono text-xs whitespace-pre-wrap text-muted"
              >
                {call.result}
              </pre>
            )}
            {call.status === "done" && call.result && (
              <Button
                size="sm"
                variant="ghost"
                className="mt-2"
                onClick={() =>
                  void startOnce(() =>
                    submitAgent(
                      `MCP ${call.server} / ${call.tool} returned:\n${call.result}\n\nContinue from this.`,
                      "composer",
                    ),
                  )
                }
              >
                Continue with this
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
