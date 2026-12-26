import { useEffect, useRef, useState } from "react";
import { FOCUSABLE, PASSED_OVER, trapTarget } from "@/lib/ui/focus-trap";

/**
 * The element that had focus before the open modal took it. Recorded on every
 * focus outside a modal, because a dialog's autoFocus field takes focus before
 * any effect of the dialog runs, and by then the opener is gone.
 */
let lastOutside: HTMLElement | null = null;
if (typeof document !== "undefined") {
  document.addEventListener(
    "focusin",
    (event) => {
      if (event.target instanceof HTMLElement && !event.target.closest('[aria-modal="true"]'))
        lastOutside = event.target;
    },
    true,
  );
}

function reachable(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) =>
      !el.matches(PASSED_OVER) &&
      el.getClientRects().length > 0 &&
      !el.closest("[inert]") &&
      getComputedStyle(el).visibility !== "hidden",
  );
}

/**
 * A modal dialog for the keyboard and a screen reader (WAI-ARIA dialog
 * pattern): focus moves in when it opens, Tab and Shift+Tab stay inside,
 * Escape closes it, and focus goes back to where it was when it closes.
 * Spread `dialogProps` on the dialog's panel, give `ref` to it, and name it
 * with `aria-labelledby` (its heading) or `aria-label`. `data-autofocus` on
 * the panel or a control inside says where focus starts.
 */
export function useModal<T extends HTMLElement>(onClose: () => void) {
  const [panel, setPanel] = useState<T | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (!panel) return;
    const opener = lastOutside;
    // An autoFocus field is already in. Otherwise what asks for it with data-autofocus (the panel itself, for a
    // dialog that is mostly reading, so the arrow keys scroll it), else the first control, else the panel.
    if (!panel.contains(document.activeElement)) {
      const asked = panel.hasAttribute("data-autofocus")
        ? panel
        : panel.querySelector<HTMLElement>("[data-autofocus]");
      (asked ?? reachable(panel)[0] ?? panel).focus({ preventScroll: true });
    }

    function onKey(event: KeyboardEvent) {
      if (!panel) return;
      if (event.key === "Escape") {
        // A menu or field inside that used Escape for itself has already said so.
        if (event.defaultPrevented) return;
        event.preventDefault();
        close.current();
        return;
      }
      // A field that uses Tab for itself has said so too.
      if (event.key !== "Tab" || event.defaultPrevented) return;
      event.preventDefault();
      const items = reachable(panel);
      let at = items.findIndex((el) => el === document.activeElement);
      for (let tries = items.length; tries > 0; tries--) {
        at = trapTarget(items.length, at, event.shiftKey);
        const next = items[at]!;
        next.focus();
        // One that does not take it, such as a control in a disabled group, is passed over.
        if (document.activeElement !== next) continue;
        // Tab selects what a field holds, so that typing replaces it.
        if (next instanceof HTMLInputElement) next.select();
        return;
      }
      panel.focus();
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // Back where the keyboard was, unless that is gone or focus has already moved on to something else.
      if (
        opener?.isConnected &&
        (!document.activeElement ||
          document.activeElement === document.body ||
          panel.contains(document.activeElement))
      )
        opener.focus({ preventScroll: true });
    };
  }, [panel]);

  return {
    ref: setPanel,
    dialogProps: { role: "dialog", "aria-modal": true, tabIndex: -1 } as const,
  };
}
