import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Textarea } from "@/components/ui/textarea";
import { useIdeUi } from "@/lib/ui-store";
import { useWorkspace } from "@/lib/workspace/store";
import { submitAgent } from "@/lib/agent/run";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useAccount } from "@/lib/billing/use-account";
import { quoteRun, replayQuote } from "@/lib/billing/cost";
import { cn } from "@/lib/utils";

export function InlineEdit() {
  const open = useIdeUi((s) => s.inlineOpen);
  const setInlineOpen = useIdeUi((s) => s.setInlineOpen);
  const selection = useWorkspace((s) => s.selection);
  const agentRunning = useWorkspace((s) => s.agentRunning);
  const { user, isPending } = useCurrentUserState();
  const { account } = useAccount();
  const [draft, setDraft] = useState("");
  // Replay (the public demo) runs recorded answers: no cost, and no account needed.
  const replay = useIdeUi((s) => s.aiReplay);
  const canSend = Boolean(user) || replay;
  const quote = replay ? replayQuote(quoteRun(account)) : quoteRun(account);
  const ready = canSend && !agentRunning && !quote.blocked;

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center px-4 pt-[18vh] md:justify-end md:pr-[min(28vw,420px)] md:pt-24">
      <button
        type="button"
        aria-label="Close inline edit"
        className="absolute inset-0 bg-bg/50"
        onClick={() => setInlineOpen(false)}
      />
      <form
        className="relative z-10 w-full max-w-md rounded-2xl border border-border bg-surface p-3 shadow-[var(--shadow-float)]"
        onSubmit={async (e) => {
          e.preventDefault();
          // Enter comes here too, also while Generate cannot be pressed: what is typed stays.
          if (!draft.trim() || !ready) return;
          setInlineOpen(false);
          const instruction = draft;
          setDraft("");
          await submitAgent(instruction, "inline", account?.modelSource ?? "hosted");
        }}
      >
        <div className="mb-2 flex items-center gap-2 px-1">
          <Sparkles className="size-3.5 text-accent" />
          <p className="text-[13px] font-medium">Inline edit</p>
          <span className="truncate text-xs text-subtle">
            {selection ? `${selection.path}:${selection.fromLine}` : "current line"}
          </span>
        </div>
        {!isPending && !canSend ? (
          <div className="px-1 py-2">
            <p className="text-sm text-muted">Sign in to edit with the agent.</p>
            <Link
              to="/login"
              search={{ next: "/app" }}
              className={cn(buttonVariants({ size: "sm" }), "mt-3")}
            >
              Sign in
            </Link>
          </div>
        ) : (
          <>
            <Textarea
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Describe the change for the selected code"
              className="min-h-24"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
                if (e.key === "Escape") setInlineOpen(false);
              }}
            />
            {replay && (
              <p className="mt-1.5 px-1 text-xs text-subtle">
                Recorded fixes only: select a line one of the demo&apos;s bugs is on, such as the
                return in listTasks, and ask to fix it.
              </p>
            )}
            <div className="mt-2 flex items-center justify-end gap-2">
              <p
                role="status"
                className={cn(
                  "mr-auto text-xs",
                  quote.blockReason ? "text-pretty text-warn" : "truncate text-subtle",
                )}
              >
                {quote.blockReason ?? (agentRunning ? "Composer is still answering." : quote.label)}
              </p>
              <Button variant="ghost" size="sm" onClick={() => setInlineOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={!draft.trim() || !ready}>
                Generate
              </Button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
