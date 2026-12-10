import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { Versions } from "@/lib/bot/chat-saved";

/* Editing a message and its versions, as the private chat and the team bots' chats show them. */

/**
 * One of the person's messages, open to change: sending it takes the conversation back to it and
 * asks again from there, as Grok and ChatGPT do, keeping what was there as an earlier version.
 * Enter sends, Shift+Enter is a new line, Escape leaves it as it was.
 */
export function EditMessage({
  text,
  dropped,
  hadFiles,
  onChange,
  onCancel,
  onSend,
}: {
  text: string;
  /** How many messages after it are put aside, kept as the earlier version. */
  dropped: number;
  /** It came with pictures or files, which are not sent again. */
  hadFiles: boolean;
  onChange: (text: string) => void;
  onCancel: () => void;
  onSend: () => void;
}) {
  const ready = text.trim().length > 0;
  return (
    <form
      className="w-full max-w-[85%] rounded-2xl border border-border bg-elevated p-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onSend();
      }}
      data-edit-form
    >
      <Textarea
        autoFocus
        value={text}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (ready) onSend();
          }
        }}
        rows={Math.min(8, Math.max(2, text.split("\n").length))}
        aria-label="Your message, edited"
        className="min-h-0 resize-none border-0 bg-transparent px-2 py-1.5 text-sm shadow-none focus-visible:ring-0"
      />
      <div className="mt-1 flex flex-wrap items-center justify-end gap-2 px-1">
        <p className="mr-auto text-xs text-pretty text-subtle">
          {dropped === 0
            ? "Asks this instead. The earlier one is kept: the arrows go back to it."
            : `Asks this instead. The earlier one and the ${dropped === 1 ? "message" : `${dropped} messages`} after it are kept: the arrows go back to them.`}
          {hadFiles && " What it came with is not sent again."}
        </p>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!ready}>
          Send
        </Button>
      </div>
    </form>
  );
}

/**
 * "‹ 2 / 3 ›" where an edit or a new answer left versions: each arrow shows the one before or after,
 * with what followed it then.
 */
export function VersionSwitch({
  versions,
  disabled,
  what,
  onShow,
}: {
  versions: Versions;
  disabled: boolean;
  /** What the versions are of, for the arrows' names. */
  what: "question" | "answer";
  onShow: (index: number) => void;
}) {
  const count = versions.others.length + 1;
  const at = versions.at;
  const arrow =
    "grid size-7 place-items-center rounded-md text-subtle hover:bg-elevated hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent";
  return (
    <div className="inline-flex items-center text-xs text-subtle tabular-nums" data-versions>
      <button
        type="button"
        className={arrow}
        disabled={disabled || at === 0}
        onClick={() => onShow(at - 1)}
        aria-label={`Earlier ${what}`}
        title={`Earlier ${what}`}
      >
        <ChevronLeft className="size-3.5" aria-hidden />
      </button>
      <span aria-live="polite">
        {at + 1} / {count}
      </span>
      <button
        type="button"
        className={arrow}
        disabled={disabled || at === count - 1}
        onClick={() => onShow(at + 1)}
        aria-label={`Later ${what}`}
        title={`Later ${what}`}
      >
        <ChevronRight className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}
