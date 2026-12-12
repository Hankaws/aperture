import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";

/** A message about a missing model key or endpoint, which Settings is where to fix. */
const SETTINGS = /key|endpoint|Settings/i;

/**
 * An answer that did not come, said plainly with what to do next as buttons, as the chat apps
 * do: Open Settings when the key or endpoint is the trouble, and Try again when there is a
 * question to send again. Shared by your own bot's chat and the team bots' chats.
 */
export function ChatError({
  text,
  onRetry,
  busy = false,
  onNavigate,
  children,
}: {
  text: string;
  /** Sends the question again; left out when there is none. */
  onRetry?: () => void;
  busy?: boolean;
  /** Called on the way to Settings (a chat over a page closes itself). */
  onNavigate?: () => void;
  /** Anything that goes between the notice and its buttons, such as earlier versions. */
  children?: ReactNode;
}) {
  const settings = SETTINGS.test(text);
  return (
    <div className="space-y-2" data-chat-error>
      <div className="flex items-start gap-2 rounded-xl border border-border bg-elevated/40 px-3 py-2.5 text-sm">
        <AlertCircle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
        <p className="min-w-0 flex-1 text-pretty">
          <span className="sr-only">Not answered: </span>
          {text}
        </p>
      </div>
      {children}
      {(settings || onRetry) && (
        <div className="flex flex-wrap gap-2">
          {settings && (
            <Link
              to="/settings"
              search={{ tab: "models" }}
              onClick={onNavigate}
              className={buttonVariants({ variant: "default", size: "sm" })}
            >
              Open Settings
            </Link>
          )}
          {onRetry && (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
