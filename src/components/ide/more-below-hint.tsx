import { ChevronDown } from "lucide-react";
import { moreBelowLabel, type MoreBelow } from "@/lib/ui/more-below";

/**
 * A fade over the bottom edge with what is below and a button that scrolls
 * to it. Last child of the scrolling box: sticky to its bottom, and with a
 * negative margin it takes no room, so showing or hiding it moves nothing.
 */
export function MoreBelowHint({ more, onMore }: { more: MoreBelow | null; onMore: () => void }) {
  if (!more) return null;
  return (
    <div
      className="pointer-events-none sticky bottom-0 -mt-10 flex h-10 items-end justify-center bg-linear-to-t from-elevated from-40% to-transparent pb-1.5 md:hidden"
      data-more-below
    >
      <button
        type="button"
        onClick={onMore}
        className="pointer-events-auto inline-flex min-h-6 items-center gap-1 rounded-full border border-border bg-surface px-2.5 text-[11px] text-fg shadow-[var(--shadow-float)]"
      >
        <ChevronDown className="size-3.5" aria-hidden />
        {moreBelowLabel(more)}
      </button>
    </div>
  );
}
