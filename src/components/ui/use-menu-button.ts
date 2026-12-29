import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { menuKeyTarget } from "@/lib/ui/menu-keys";
import { useCloseOnLeave } from "@/lib/ui/use-close-on-leave";

/**
 * A button and the small menu it opens (WAI-ARIA menu button). The first item takes the focus,
 * arrows, Home and End move between the items, and it closes on Escape with the focus back on the
 * button, on a click anywhere else, and when Tab goes on. `box` holds both and takes `onKeyDown`.
 */
export function useMenuButton() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus({ preventScroll: true });
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);
  useCloseOnLeave(box, open, () => setOpen(false));

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!open) return;
    if (event.key === "Escape") {
      // Only the menu: a panel around it closes on Escape too.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
      return;
    }
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const next = menuKeyTarget(event.key, at, all.length);
    if (next === null) return;
    event.preventDefault();
    all[next]?.focus();
  };

  return { open, setOpen, box, button, onKeyDown };
}
