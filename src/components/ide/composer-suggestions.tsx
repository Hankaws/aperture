import { useLayoutEffect, useRef, type ReactNode } from "react";

export function ComposerSuggestions({
  active,
  label,
  children,
}: {
  active: number;
  label: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    const row = list?.children.item(active);
    if (!list || !row) return;

    // Scroll only this list. Moving the page can hide the caret on short screens.
    const top = list.getBoundingClientRect().top + list.clientTop;
    const bottom = top + list.clientHeight;
    const item = row.getBoundingClientRect();
    if (item.top < top) list.scrollTop += item.top - top;
    else if (item.bottom > bottom) list.scrollTop += item.bottom - bottom;
  }, [active]);

  return (
    <ul
      ref={ref}
      aria-label={label}
      className="mb-2 max-h-56 overflow-y-auto rounded-lg border border-border bg-elevated py-1"
    >
      {children}
    </ul>
  );
}
