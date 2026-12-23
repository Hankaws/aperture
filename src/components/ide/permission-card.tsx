import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { answerAgent } from "@/lib/acp/api";
import { isWaiting, type AgentPermission, type PermissionOption } from "@/lib/acp/permission";
import { useWorkspace } from "@/lib/workspace/store";

const WANTS: Record<string, string | undefined> = {
  read: "read files",
  edit: "change files",
  delete: "delete files",
  move: "move files",
  search: "search",
  execute: "run a command",
  fetch: "fetch from the network",
};

/** An outside agent asks before it acts. The answer goes to the agent: Aperture runs nothing. */
export function PermissionCard({ messageId, ask }: { messageId: string; ask: AgentPermission }) {
  const [error, setError] = useState("");
  const waiting = isWaiting(ask);

  function show(answer?: string) {
    const ws = useWorkspace.getState();
    const asks = ws.messages.find((message) => message.id === messageId)?.permissions;
    ws.patchMessage(messageId, {
      permissions: asks?.map((row) => (row.id === ask.id && row.ticket ? { ...row, answer } : row)),
    });
  }

  async function reply(option: PermissionOption) {
    setError("");
    show(option.name);
    const sent = await answerAgent({
      data: { ticket: ask.ticket ?? "", optionId: option.id },
    }).catch(() => ({ ok: false as const, error: "Your answer may not have arrived." }));
    if (sent.ok) return;
    // The buttons come back, unless the agent has gone on.
    show();
    setError(sent.error);
  }

  return (
    <div
      className={`mt-2 rounded-lg border px-3 py-2 ${waiting ? "border-warn/40 bg-warn/5" : "border-border bg-bg"}`}
      role="group"
      aria-label={`${ask.agent} asks for permission`}
    >
      {waiting && <p className="text-xs font-medium text-warn">Needs your answer</p>}
      <p className="mt-1 text-sm text-pretty text-fg">
        {ask.agent} {waiting ? "wants" : "wanted"} to {WANTS[ask.kind] ?? "take this step"} on its
        own server:
      </p>
      {/* All of it is above the buttons: in a box that scrolls, the last line could go unseen. */}
      <pre
        tabIndex={waiting ? undefined : 0}
        className={`mt-2 rounded-md bg-elevated px-2 py-1.5 font-mono text-xs break-words whitespace-pre-wrap text-fg ${waiting ? "" : "max-h-48 overflow-auto"}`}
      >
        {ask.what}
      </pre>
      {waiting && (
        <div className="mt-2 flex flex-wrap gap-2">
          {ask.options.map((option) => (
            <Button
              key={option.id}
              type="button"
              size="sm"
              variant={option.kind === "allow_once" ? "default" : "outline"}
              onClick={() => void reply(option)}
              className="h-auto max-w-full py-1 text-left whitespace-normal"
            >
              {option.name}
            </Button>
          ))}
        </div>
      )}
      {error && (
        <p className="mt-2 text-xs text-pretty text-danger" role="alert">
          {error}
        </p>
      )}
      {waiting && ask.until && <TimeLeft until={ask.until} />}
      {waiting && ask.options.some((option) => option.kind.endsWith("_always")) && (
        <p className="mt-1 text-xs text-pretty text-subtle">
          {ask.agent} keeps an “always” answer itself. Aperture cannot take it back.
        </p>
      )}
      {!waiting && (
        <p className="mt-2 text-xs text-muted">
          {ask.answer ? `You answered: ${ask.answer}` : "Not answered."}
        </p>
      )}
    </div>
  );
}

function TimeLeft({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.round((until - now) / 1000));
  return (
    <p className="mt-2 text-xs text-subtle">
      The run ends in {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}, answered
      or not.
    </p>
  );
}
