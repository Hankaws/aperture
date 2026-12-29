import { useEffect, useState, type RefObject } from "react";
import { usePrefersReducedMotion } from "./use-reduced-motion";

/** Whether any of it, but for the window's last strip, can be seen where the page stands. */
export function onScreen(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  return rect.top < window.innerHeight * 0.96 && rect.bottom > 0;
}

/**
 * Observes when an element enters the viewport once.
 * Immediately true under prefers-reduced-motion, when IntersectionObserver is
 * unavailable, or when the element is already in view on mount.
 */
export function useInView(
  ref: RefObject<HTMLElement | null>,
  options: { threshold?: number; rootMargin?: string } = {},
) {
  const reduced = usePrefersReducedMotion();
  const [inView, setInView] = useState(reduced);
  const threshold = options.threshold ?? 0.14;
  const rootMargin = options.rootMargin ?? "0px 0px -6% 0px";

  useEffect(() => {
    if (reduced) {
      setInView(true);
      return;
    }
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    if (onScreen(el)) {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          io.disconnect();
        }
      },
      { threshold, rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, reduced, threshold, rootMargin]);

  return reduced || inView;
}
