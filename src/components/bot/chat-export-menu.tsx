import { useEffect, useRef, useState } from "react";
import { Copy, Download, FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { chatFileName, chatMarkdown } from "@/lib/bot/chat-export";
import type { Entry } from "@/lib/bot/chat-saved";

/** Export in a chat's header: the conversation as Markdown, copied or saved as a file. */
export function ChatExportMenu({
  title,
  botName,
  entries,
}: {
  title: string;
  botName: string;
  entries: readonly Entry[];
}) {
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const markdown = () => chatMarkdown({ title, botName, entries, at: new Date() });

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown());
      setSaid("Copied as Markdown.");
    } catch {
      setSaid("This browser would not copy. Save it instead.");
    }
    setOpen(false);
  }

  function save() {
    const url = URL.createObjectURL(new Blob([markdown()], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = chatFileName(title, new Date());
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSaid("Saved.");
    setOpen(false);
  }

  useEffect(() => {
    if (!said) return;
    const done = setTimeout(() => setSaid(null), 2500);
    return () => clearTimeout(done);
  }, [said]);

  const item =
    "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-fg hover:bg-elevated";
  return (
    <div ref={root} className="relative">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Export the chat"
        title="Export the chat"
      >
        <FileDown className="size-4" />
      </Button>
      {open && (
        <div
          role="menu"
          aria-label="Export the chat"
          className="absolute top-full right-0 z-40 mt-1 w-52 rounded-xl border border-border bg-bg p-1 shadow-[var(--shadow-float)]"
        >
          <button type="button" role="menuitem" className={item} onClick={() => void copy()}>
            <Copy className="size-3.5 text-subtle" aria-hidden /> Copy as Markdown
          </button>
          <button type="button" role="menuitem" className={item} onClick={save}>
            <Download className="size-3.5 text-subtle" aria-hidden /> Save as Markdown
          </button>
        </div>
      )}
      <span
        role="status"
        className={
          said
            ? "absolute top-full right-0 z-40 mt-1 rounded-md bg-elevated px-2 py-1 text-xs whitespace-nowrap text-muted"
            : "sr-only"
        }
      >
        {said ?? ""}
      </span>
    </div>
  );
}
