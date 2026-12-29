import { useEffect, type RefObject } from "react";

/** Subtle scroll depth for homepage previews. Only transforms change; layout stays put. */
export function useScrollParallax(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let cleanup: (() => void) | undefined;

    const start = () => {
      const items = [...root.querySelectorAll<HTMLElement>(".mo-parallax")].map((el) => ({
        el,
        anchor: el.closest<HTMLElement>(".mo-card-reveal") ?? el,
        last: "",
      }));
      let frame = 0;

      const update = () => {
        frame = 0;
        if (reduced.matches) return;
        const vh = window.innerHeight;
        const amplitude = window.innerWidth < 768 ? 4 : 10;
        const values = items.map(({ anchor }) => {
          const rect = anchor.getBoundingClientRect();
          const center = rect.top + rect.height / 2;
          const ratio = Math.max(-1, Math.min(1, (center - vh / 2) / (vh * 0.75)));
          return (-ratio * amplitude).toFixed(2) + "px";
        });
        items.forEach((item, i) => {
          const value = values[i]!;
          if (value !== item.last) {
            item.el.style.setProperty("--mo-parallax", value);
            item.last = value;
          }
        });
      };

      const request = () => {
        if (!frame && !reduced.matches) frame = window.requestAnimationFrame(update);
      };

      window.addEventListener("scroll", request, { passive: true });
      window.addEventListener("resize", request, { passive: true });
      const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(request);
      resize?.observe(root);
      update();
      return () => {
        window.removeEventListener("scroll", request);
        window.removeEventListener("resize", request);
        resize?.disconnect();
        if (frame) window.cancelAnimationFrame(frame);
        for (const { el } of items) el.style.removeProperty("--mo-parallax");
      };
    };

    const sync = () => {
      cleanup?.();
      cleanup = reduced.matches ? undefined : start();
    };
    sync();
    reduced.addEventListener("change", sync);
    return () => {
      reduced.removeEventListener("change", sync);
      cleanup?.();
    };
  }, [ref]);
}
