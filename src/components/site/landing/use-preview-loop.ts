import { useEffect, useState, type RefObject } from "react";

export type PreviewLoop = {
  /** The latest discrete milestone, in milliseconds. Frozen at playMs while holding. */
  playMs: number;
  /** True while highlights and status badges gently return to idle before the next forward pass. */
  resetting: boolean;
  /** True once the preview has been well in view at least once. */
  started: boolean;
};

const MILESTONE_SEPARATOR = ",";

/**
 * Loops a forward pass: play discrete milestones, hold the finished state,
 * clear the highlights, then play forward again.
 *
 * One timeout is scheduled per milestone; CSS handles the motion between them.
 * The remaining time is preserved while off screen or in a hidden tab.
 */
export function usePreviewLoop(
  ref: RefObject<HTMLElement | null>,
  reduced: boolean,
  playMs: number,
  milestones: readonly number[],
  holdMs = 3000,
  resetMs = 600,
): PreviewLoop {
  const [snapshot, setSnapshot] = useState({ elapsed: 0, started: false });
  const key = milestones.join(MILESTONE_SEPARATOR);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced) {
      delete el.dataset.moPaused;
      setSnapshot({ elapsed: 0, started: false });
      return;
    }

    const resetAt = playMs + holdMs;
    const cycle = resetAt + resetMs;
    const points = [
      ...new Set([
        ...key
          .split(MILESTONE_SEPARATOR)
          .filter(Boolean)
          .map(Number)
          .filter((n) => n > 0 && n < playMs),
        playMs,
        resetAt,
        cycle,
      ]),
    ].sort((a, b) => a - b);

    let elapsed = 0;
    let since = 0;
    let timer = 0;
    let running = false;
    let began = false;
    let inView = typeof IntersectionObserver === "undefined";

    const schedule = () => {
      const next = points.find((point) => point > elapsed) ?? cycle;
      since = performance.now();
      timer = window.setTimeout(
        () => {
          timer = 0;
          elapsed = next;
          if (elapsed >= cycle) elapsed = 0;
          setSnapshot({ elapsed, started: true });
          if (running) schedule();
        },
        Math.max(0, next - elapsed),
      );
    };

    const sync = () => {
      const on = began && inView && !document.hidden;
      el.dataset.moPaused = on ? "false" : "true";
      if (on && !running) {
        running = true;
        schedule();
      } else if (!on && running) {
        running = false;
        window.clearTimeout(timer);
        timer = 0;
        const next = points.find((point) => point > elapsed) ?? cycle;
        elapsed = Math.min(next, elapsed + Math.max(0, performance.now() - since));
        setSnapshot({ elapsed, started: began });
      }
    };

    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              const entry = entries[entries.length - 1];
              if (!entry) return;
              inView = entry.isIntersecting && entry.intersectionRatio > 0;
              const viewportHeight = entry.rootBounds?.height ?? window.innerHeight;
              // Wait until the preview itself is well in view, so a neighbouring
              // card peeking into the viewport does not finish before it is read.
              if (
                inView &&
                !began &&
                (entry.intersectionRatio >= 0.6 ||
                  entry.intersectionRect.height >= viewportHeight * 0.6)
              ) {
                began = true;
                setSnapshot({ elapsed, started: true });
              }
              sync();
            },
            { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
          );

    if (observer) observer.observe(el);
    else {
      began = true;
      setSnapshot({ elapsed: 0, started: true });
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      running = false;
      window.clearTimeout(timer);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", sync);
      delete el.dataset.moPaused;
    };
  }, [ref, reduced, playMs, holdMs, resetMs, key]);

  if (reduced) return { playMs, resetting: false, started: true };
  if (!snapshot.started) return { playMs: 0, resetting: false, started: false };

  const t = snapshot.elapsed;
  if (t < playMs) return { playMs: t, resetting: false, started: true };
  if (t < playMs + holdMs) return { playMs, resetting: false, started: true };
  return { playMs, resetting: true, started: true };
}

/** Count of milestones reached in a forward pass. */
export function reachedSteps(loop: PreviewLoop, milestones: readonly number[]) {
  if (!loop.started) return 0;
  return milestones.filter((ms) => loop.playMs >= ms).length;
}
