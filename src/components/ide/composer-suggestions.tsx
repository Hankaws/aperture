import { X } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";

export function ComposerSuggestions({
  active,
  label,
  onDismiss,
  children,
}: {
  active: number;
  label: string;
  onDismiss: () => void;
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
    <div className="mb-2 flex max-h-56 flex-col overflow-hidden rounded-lg border border-border bg-elevated">
      <div className="flex shrink-0 items-center justify-between border-b border-border pl-2.5 text-xs font-medium text-muted">
        {label}
        <button
          type="button"
          aria-label="Dismiss suggestions"
          className="grid size-8 place-items-center rounded-lg hover:bg-list-hover hover:text-fg focus-visible:-outline-offset-2 pointer-coarse:size-11"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onDismiss}
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <ul ref={ref} aria-label={label} className="min-h-0 overflow-y-auto py-1">
        {children}
      </ul>
    </div>
  );
}
