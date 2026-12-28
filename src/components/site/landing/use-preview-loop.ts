import { useEffect, useState, type RefObject } from "react";

export type PreviewLoop = {
  /** Milliseconds into the current play, from 0 to playMs. Frozen at playMs while holding. */
  playMs: number;
  /** True while the finished picture eases back to its start before the next play. */
  resetting: boolean;
  /** 0 at the start of the reset, 1 at its end. */
  resetT: number;
  /** True once the preview has been on screen at least once. */
  started: boolean;
  /** True once the first reset has begun, so later hidden stages rest unseen. */
  replayed: boolean;
};

const ease = (t: number) => 1 - (1 - t) ** 3;

/**
 * Class for a stage that is not shown yet. Before the first reset it is the
 * original hidden stage. While resetting, stages ease back at full opacity and
 * then hide. After that they rest hidden without fading, until they appear again.
 */
export function hiddenStageClass(loop: PreviewLoop) {
  if (loop.resetting) return "mo-loop-out";
  if (loop.replayed) return "mo-loop-rest";
  return "mo-stage-hidden";
}

/**
 * Where a staged preview is in its play, as milliseconds of its own timeline.
 * While resetting it runs the timeline backwards, so stages leave in reverse order.
 */
export function loopTimeline(loop: PreviewLoop, playMs: number) {
  if (!loop.resetting) return loop.playMs;
  return playMs * (1 - ease(loop.resetT));
}

/**
 * Loops an inner card preview: play for playMs, hold the finished state for holdMs,
 * ease back for resetMs, then play again.
 *
 * The clock only advances while the element is on screen and the tab is visible.
 * Reduced motion never starts the clock; callers show the finished state instead.
 */
export function usePreviewLoop(
  ref: RefObject<HTMLElement | null>,
  reduced: boolean,
  playMs: number,
  holdMs = 3500,
  resetMs = 800,
): PreviewLoop {
  const [elapsed, setElapsed] = useState(0);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (reduced) return;
    const el = ref.current;
    if (!el) return;
    let inView = typeof IntersectionObserver === "undefined";
    let frame = 0;
    let last = 0;
    let running = false;

    const tick = (now: number) => {
      if (!running) return;
      if (last) {
        const dt = Math.min(100, now - last);
        setElapsed((t) => t + dt);
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    const sync = () => {
      const on = inView && !document.hidden;
      if (on) setStarted(true);
      if (on && !running) {
        running = true;
        last = 0;
        frame = requestAnimationFrame(tick);
      } else if (!on && running) {
        running = false;
        cancelAnimationFrame(frame);
      }
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              const entry = entries[entries.length - 1];
              inView = Boolean(entry?.isIntersecting);
              sync();
            },
            { threshold: 0 },
          );
    observer?.observe(el);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      running = false;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [ref, reduced]);

  if (reduced) return { playMs, resetting: false, resetT: 0, started: true, replayed: false };

  const cycle = playMs + holdMs + resetMs;
  const t = elapsed % cycle;
  const replayed = elapsed >= playMs + holdMs;
  if (!started) return { playMs: 0, resetting: false, resetT: 0, started: false, replayed };
  if (t < playMs) return { playMs: t, resetting: false, resetT: 0, started: true, replayed };
  if (t < playMs + holdMs) return { playMs, resetting: false, resetT: 0, started: true, replayed };
  return {
    playMs,
    resetting: true,
    resetT: Math.min(1, (t - playMs - holdMs) / resetMs),
    started: true,
    replayed,
  };
}

/**
 * True while the element is on screen and the tab is visible. Unlike useInView,
 * it turns false again when the element scrolls away or the tab is hidden.
 */
export function useOnScreen(ref: RefObject<HTMLElement | null>) {
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let inView = typeof IntersectionObserver === "undefined";
    const sync = () => setOnScreen(inView && !document.hidden);
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              const entry = entries[entries.length - 1];
              inView = Boolean(entry?.isIntersecting);
              sync();
            },
            { threshold: 0 },
          );
    observer?.observe(el);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [ref]);
  return onScreen;
}
