import { useCallback, useEffect, useState } from "react";
import { moreBelow, type MoreBelow, type Span } from "@/lib/ui/more-below";

/** The hint's height: rows under it count as not yet seen. Matches `h-10` in `more-below-hint.tsx`. */
export const HINT_COVER = 40;

function spans(root: HTMLElement, selector: string): Span[] {
  const out: Span[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(selector)) {
    // A row folded behind "Show all" has no box: it is not something to scroll to.
    const rect = el.getBoundingClientRect();
    if (rect.height > 0) out.push({ top: rect.top, bottom: rect.bottom });
  }
  return out;
}

/**
 * Watches a capped box that scrolls on its own and says what is below its
 * bottom edge. Give `ref` to the box. Re-measures on scroll, on resize and
 * when the content changes (checks coming in, "Show all", a row opened).
 */
export function useMoreBelow(): {
  ref: (el: HTMLElement | null) => void;
  more: MoreBelow | null;
  scrollMore: () => void;
} {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [more, setMore] = useState<MoreBelow | null>(null);

  useEffect(() => {
    if (!box) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const rect = box.getBoundingClientRect();
      const next = moreBelow(
        {
          top: rect.top,
          bottom: rect.top + box.clientHeight,
          scrollTop: box.scrollTop,
          clientHeight: box.clientHeight,
          scrollHeight: box.scrollHeight,
        },
        spans(box, "[data-check]"),
        spans(box, "[data-strip-file]"),
        HINT_COVER,
      );
      setMore((last) =>
        last?.checks === next?.checks &&
        last?.files === next?.files &&
        (last === null) === (next === null)
          ? last
          : next,
      );
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    box.addEventListener("scroll", soon, { passive: true });
    const resized = new ResizeObserver(soon);
    resized.observe(box);
    const changed = new MutationObserver(soon);
    changed.observe(box, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-all", "data-status", "class"],
    });
    return () => {
      box.removeEventListener("scroll", soon);
      resized.disconnect();
      changed.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [box]);

  const scrollMore = useCallback(() => {
    if (!box) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Most of a screenful, so the row that was cut at the edge stays in sight at the top.
    box.scrollBy({
      top: Math.max(box.clientHeight - HINT_COVER * 2, 40),
      behavior: still ? "auto" : "smooth",
    });
  }, [box]);

  return { ref: setBox, more, scrollMore };
}
