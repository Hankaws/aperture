import { useEffect, useRef, type RefObject } from "react";
import { quoteSelection } from "@/lib/bot/cards";

/**
 * Quoting the chat: text selected in the thread goes into the box as a Markdown quote, with
 * ⌘/Ctrl+L or from the + menu. `selected` reads the selection now (the menu reads it as its
 * button is pressed, before the press can clear it); `quote` puts text in the box.
 */
export function useQuote({
  thread,
  box,
  draft,
  setDraft,
}: {
  thread: RefObject<HTMLElement | null>;
  box: RefObject<HTMLTextAreaElement | null>;
  draft: string;
  setDraft: (next: string) => void;
}) {
  const draftNow = useRef(draft);
  draftNow.current = draft;
  const setNow = useRef(setDraft);
  setNow.current = setDraft;

  const selected = (): string | null => {
    const sel = window.getSelection();
    const text = sel?.toString() ?? "";
    const node = sel?.anchorNode;
    return text.trim() && node && thread.current?.contains(node) ? text : null;
  };

  const quote = (text: string) => {
    const next = quoteSelection(draftNow.current, text);
    setNow.current(next);
    requestAnimationFrame(() => {
      const el = box.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.length, next.length);
    });
  };

  const selectedNow = useRef(selected);
  selectedNow.current = selected;
  const quoteNow = useRef(quote);
  quoteNow.current = quote;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "l" || event.altKey || event.shiftKey) return;
      if (!(event.metaKey || event.ctrlKey)) return;
      const text = selectedNow.current();
      if (!text) return;
      event.preventDefault();
      quoteNow.current(text);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return { selected, quote };
}
