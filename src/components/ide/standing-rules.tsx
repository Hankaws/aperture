import { useMemo, useRef, useSyncExternalStore } from "react";
import { ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { whatGoes } from "@/lib/acp/context";
import { hasCodeRange, selectionNow } from "@/lib/workspace/edits";
import {
  clearStanding,
  readStanding,
  saveStanding,
  subscribeStanding,
  type StandingRule,
} from "@/lib/workspace/lessons";
import { useWorkspace } from "@/lib/workspace/store";

/** The rules this browser keeps for every project. As text while they are compared: a list read anew is a new one. */
function useStanding(): StandingRule[] {
  const kept = useSyncExternalStore(
    subscribeStanding,
    () => JSON.stringify(readStanding()),
    () => "[]",
  );
  return useMemo(() => JSON.parse(kept) as StandingRule[], [kept]);
}

/** What a send takes along to an agent on someone else's server. */
export function WhatGoes({ agent }: { agent: string }) {
  const rules = useStanding().length;
  const code = useWorkspace((s) => (hasCodeRange(selectionNow(s)) ? s.selection : null));
  return <p className="min-w-0 leading-snug text-pretty">{whatGoes(agent, code, rules)}</p>;
}

/** Every task takes these along, whichever agent does it, so here they can be read and taken out. */
export function StandingRules() {
  const rules = useStanding();
  const summary = useRef<HTMLElement>(null);
  if (!rules.length) return null;
  return (
    <details className="group mt-1 min-w-0 px-1 text-xs text-subtle" data-standing-rules>
      <summary
        ref={summary}
        className="flex min-h-6 w-fit cursor-pointer list-none items-center gap-1 hover:text-fg [&::-webkit-details-marker]:hidden"
      >
        <ChevronRight
          className="size-3 shrink-0 transition-transform group-open:rotate-90"
          aria-hidden
        />
        {rules.length === 1 ? "1 rule" : `${rules.length} rules`} for every project
      </summary>
      <div className="mt-1 space-y-2 rounded-lg border border-border bg-bg p-2 leading-relaxed text-muted">
        <p className="text-pretty">
          Kept in this browser and sent with every task. A message that starts with Always, Never or
          Do not adds one.
        </p>
        <ul className="space-y-1">
          {rules.map(({ id, line }) => (
            <li key={id} className="flex items-start gap-2">
              <span className="min-w-0 flex-1 break-words text-fg">{line}</span>
              <button
                type="button"
                className="min-h-6 shrink-0 rounded-md border border-border px-2 text-muted hover:text-fg"
                aria-label={`Remove the rule: ${line}`}
                onClick={() => {
                  clearStanding(id);
                  summary.current?.focus();
                  toast("Rule removed", {
                    position: "top-center",
                    action: { label: "Undo", onClick: () => saveStanding(id, line) },
                  });
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
