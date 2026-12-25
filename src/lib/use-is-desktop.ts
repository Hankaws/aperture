import { useSyncExternalStore } from "react";

const WIDE = "(min-width: 768px)";

/** Whether the window is wide enough for the desktop layout (Tailwind's `md`). The server says yes. */
export function useIsDesktop() {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(WIDE);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}
