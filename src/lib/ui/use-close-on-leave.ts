import { useEffect, useRef, type RefObject } from "react";

/**
 * Closes what is open over the page once the focus has gone on to something outside it: Tab would
 * otherwise reach controls that lie under it (WCAG 2.4.11). `box` holds the button and what it
 * opened. A click on nothing in particular and another window in front do not count: the focus
 * goes nowhere then.
 */
export function useCloseOnLeave(
  box: RefObject<HTMLElement | null>,
  open: boolean,
  close: () => void,
) {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    const held = box.current;
    if (!open || !held) return;
    const onLeave = (event: FocusEvent) => {
      const to = event.relatedTarget;
      if (to instanceof Node && !held.contains(to)) latest.current();
    };
    held.addEventListener("focusout", onLeave);
    return () => held.removeEventListener("focusout", onLeave);
  }, [box, open]);
}
