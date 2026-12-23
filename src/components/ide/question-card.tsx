import { MessageCircleQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AgentQuestion } from "@/lib/agent/ask";
import { visible } from "@/lib/security/visible";
import type { SandboxApproval } from "@/lib/workspace/types";

/**
 * A question the agent stopped to ask (`ask_user`), under its reply. Each
 * answer sends itself as the next message; any other answer can be typed
 * below. Once answered, or while a turn runs, the answers are only shown.
 */
export function QuestionCard({
  question,
  answerable,
  onAnswer,
}: {
  question: AgentQuestion;
  answerable: boolean;
  onAnswer: (text: string) => void;
}) {
  const options = Array.isArray(question.options) ? question.options : [];
  return (
    <div
      className="mt-2 rounded-lg border border-border bg-elevated px-3 py-2"
      role="group"
      aria-label="The agent asks"
    >
      <p className="flex items-center gap-1.5 text-xs font-medium text-accent">
        <MessageCircleQuestion className="size-3.5" aria-hidden />
        Needs your answer
      </p>
      <p className="mt-1 text-sm text-pretty text-fg">{question.text}</p>
      {options.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {options.map((option) => (
            <Button
              key={option}
              type="button"
              size="sm"
              variant="outline"
              disabled={!answerable}
              onClick={() => onAnswer(option)}
              className="h-auto max-w-full py-1 text-left whitespace-normal"
            >
              {option}
            </Button>
          ))}
        </div>
      )}
      {answerable && (
        <p className="mt-2 text-xs text-subtle">
          {options.length > 0 ? "Or type a different answer below." : "Type your answer below."}
        </p>
      )}
    </div>
  );
}

/**
 * A package.json script that names a host outside the registries. Nothing
 * runs until Run it; that is the approval the sandbox was waiting for.
 */
export function SandboxCard({
  ask,
  answerable,
  onRun,
}: {
  ask: SandboxApproval;
  answerable: boolean;
  onRun: () => void;
}) {
  const hosts = Array.isArray(ask.hosts) ? ask.hosts : [];
  return (
    <div
      className="mt-2 rounded-lg border border-warn/40 bg-warn/5 px-3 py-2"
      role="group"
      aria-label="Approve a sandbox run"
    >
      <p className="text-xs font-medium text-warn">Needs approval</p>
      <p className="mt-1 text-sm text-pretty text-fg">
        <span className="font-mono text-xs">npm run {ask.script}</span> would reach{" "}
        {hosts.join(", ") || "a host outside the package registries"}. Allowing it starts the run
        and lets the sandbox reach {hosts.length === 1 ? "that host" : "those hosts"}.
      </p>
      {ask.body && (
        <pre className="mt-2 rounded-md bg-bg px-2 py-1.5 font-mono text-xs break-words whitespace-pre-wrap text-muted">
          {visible(ask.body)}
        </pre>
      )}
      <p className="mt-2 text-xs text-subtle">
        This approves the exact current workspace and listed hosts for one run, expiring in five
        minutes.
      </p>
      <Button type="button" size="sm" className="mt-2" disabled={!answerable} onClick={onRun}>
        Run it
      </Button>
    </div>
  );
}
