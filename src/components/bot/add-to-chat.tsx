import { useEffect, useState, type RefObject } from "react";

/**
 * While text in the thread is selected, a button puts it in the box as a quote.
 * The press keeps the selection until the quote is taken.
 */
export function AddToChat({
  thread,
  onAdd,
}: {
  thread: RefObject<HTMLElement | null>;
  onAdd: (text: string) => void;
}) {
  const [offer, setOffer] = useState<{ text: string; top: number; left: number } | null>(null);
  useEffect(() => {
    const read = () => {
      const sel = window.getSelection();
      const text = sel?.toString().trim() ?? "";
      const node = sel?.anchorNode;
      if (!text || !node || !thread.current?.contains(node) || !sel?.rangeCount) {
        setOffer(null);
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setOffer(null);
        return;
      }
      setOffer({ text: text.slice(0, 2000), top: rect.top, left: rect.left + rect.width / 2 });
    };
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, [thread]);
  if (!offer) return null;
  return (
    <button
      type="button"
      className="fixed z-30 -translate-x-1/2 -translate-y-[calc(100%+6px)] rounded-full border border-border bg-surface px-2.5 py-1 text-xs font-medium text-fg shadow-lg hover:border-fg/30"
      style={{ top: offer.top, left: offer.left }}
      onMouseDown={(event) => {
        event.preventDefault();
        onAdd(offer.text);
        window.getSelection()?.removeAllRanges();
        setOffer(null);
      }}
    >
      Add to chat
    </button>
  );
}
