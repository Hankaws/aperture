import { useEffect, type RefObject } from "react";

/** Under the pill, down to the navigation: its margin in styles.css. */
const PILL_MARGIN = 8;

/**
 * On a phone Composer lies as a pill over the bottom of the code and the preview. Says how high it
 * is, as `--pill` on the workspace, so that what lies under it can scroll out above it (styles.css).
 */
export function usePillRoom(workspace: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const host = workspace.current;
    const pill = host?.querySelector("[data-composer-pill]");
    if (!on || !host || !pill) return;
    const measure = () => {
      const { height } = pill.getBoundingClientRect();
      host.style.setProperty("--pill", `${Math.ceil(height) + PILL_MARGIN}px`);
    };
    const watch = new ResizeObserver(measure);
    watch.observe(pill);
    measure();
    return () => {
      watch.disconnect();
      host.style.removeProperty("--pill");
    };
  }, [workspace, on]);
}
