import { type ReactNode } from "react";
import { Check, CircleAlert, CornerDownRight, Loader2 } from "lucide-react";
import { replyFollowUps } from "@/lib/bot/follow-ups";
import { cn } from "@/lib/utils";

/**
 * What to ask next, under the newest answer. Tapping one asks it.
 * `phase` is that one suggestion: the others wait while it sends.
 */
export type FollowPhase = "idle" | "loading" | "error" | "success";

const NOTE: Record<Exclude<FollowPhase, "idle">, string> = {
  loading: "Sending",
  error: "Try again",
  success: "Sent",
};

export function FollowUps({
  asks,
  onAsk,
  active = null,
  phase = "idle",
  disabled = false,
}: {
  asks: string[];
  onAsk: (ask: string) => void;
  /** The suggestion `phase` belongs to. */
  active?: string | null;
  phase?: FollowPhase;
  /** The bot is answering something else: every suggestion waits. */
  disabled?: boolean;
}) {
  if (asks.length === 0) return null;
  const locked = !disabled && (phase === "loading" || phase === "success");
  return (
    <div
      className="flex flex-col items-stretch gap-1.5 pt-1 sm:items-start"
      role="group"
      aria-label="Ask next"
    >
      {asks.map((ask) => {
        const mine = !disabled && active === ask && phase !== "idle";
        const tone = disabled ? "disabled" : mine ? phase : locked ? "disabled" : "idle";
        const note = mine ? NOTE[phase] : null;
        return (
          <button
            key={ask}
            type="button"
            disabled={tone === "disabled" || tone === "loading" || tone === "success"}
            aria-busy={tone === "loading" || undefined}
            onClick={() => onAsk(ask)}
            className={cn(
              "flex min-h-11 w-full max-w-full items-center gap-2 rounded-full border px-3 py-1.5 text-left text-sm transition-[color,transform,border-color] duration-150 ease-out sm:min-h-8 sm:w-auto",
              tone === "idle" &&
                "bubble-rise border-border text-muted hover:border-fg/30 hover:text-fg active:scale-[0.96]",
              tone === "disabled" && "cursor-default border-border text-subtle",
              tone === "loading" && "border-border text-fg",
              tone === "error" && "border-danger/40 text-danger hover:border-danger active:scale-[0.96]",
              tone === "success" && "border-ok/40 text-ok",
            )}
          >
            {tone === "loading" ? (
              <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
            ) : tone === "error" ? (
              <CircleAlert className="size-3.5 shrink-0" aria-hidden />
            ) : tone === "success" ? (
              <Check className="size-3.5 shrink-0" aria-hidden />
            ) : (
              <CornerDownRight className="size-3.5 shrink-0 text-subtle" aria-hidden />
            )}
            <span className="min-w-0 [overflow-wrap:anywhere]">{ask}</span>
            {note && <span className="shrink-0 text-xs">{note}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** The answer a suggestion row still belongs to: the newest one that offered any, skipping a failed reply. */
export function suggestingId(
  entries: Array<{ id: string; role: string; text: string; error?: boolean }>,
): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]!;
    if (entry.role !== "assistant" || entry.error) continue;
    if (replyFollowUps(entry.text).asks.length > 0) return entry.id;
  }
  return null;
}

/** How long "Sent" stays before the next suggestions replace it. None, if motion is reduced. */
export function sentHold(): Promise<void> {
  const reduce =
    typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, 450));
}

const SAMPLE = "Why use arr[0]?";

/** Every state of a suggestion, on the Bot page. Not a live chat. */
export function FollowUpStates() {
  const rows: Array<{ label: string; node: ReactNode }> = [
    { label: "Ready", node: <FollowUps asks={[SAMPLE]} onAsk={() => {}} /> },
    {
      label: "While the bot is answering",
      node: <FollowUps asks={[SAMPLE, "Show the test"]} onAsk={() => {}} disabled />,
    },
    {
      label: "Sending",
      node: (
        <FollowUps asks={[SAMPLE, "Show the test"]} onAsk={() => {}} active={SAMPLE} phase="loading" />
      ),
    },
    {
      label: "Could not send",
      node: (
        <FollowUps asks={[SAMPLE, "Show the test"]} onAsk={() => {}} active={SAMPLE} phase="error" />
      ),
    },
    {
      label: "Sent",
      node: (
        <FollowUps asks={[SAMPLE, "Show the test"]} onAsk={() => {}} active={SAMPLE} phase="success" />
      ),
    },
  ];
  return (
    <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <p className="text-sm font-medium">A suggestion under an answer</p>
      <p className="mt-0.5 text-xs text-pretty text-muted">
        Tap one to ask it. On a phone each row is a full-width target. A failed one stays, and says
        to try again.
      </p>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2">
        {rows.map((row) => (
          <li key={row.label} className="min-w-0">
            <p className="mb-1.5 text-[11px] text-subtle">{row.label}</p>
            <div inert>{row.node}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}
