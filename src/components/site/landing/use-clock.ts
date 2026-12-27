import { useEffect, useState } from "react";

/**
 * Reveals each step, holds the last one, fades out, then starts again.
 * Reduced motion stays on the last step and never leaves.
 */
export function useSoftLoop(steps: number, stepMs: number, holdMs: number, reduced: boolean) {
  const [phase, setPhase] = useState(reduced ? steps - 1 : 0);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (reduced) {
      setPhase(steps - 1);
      setLeaving(false);
      return;
    }
    if (leaving) {
      const id = window.setTimeout(() => {
        setLeaving(false);
        setPhase(0);
      }, 680);
      return () => window.clearTimeout(id);
    }
    if (phase < steps - 1) {
      const id = window.setTimeout(() => setPhase((n) => n + 1), stepMs);
      return () => window.clearTimeout(id);
    }
    const id = window.setTimeout(() => setLeaving(true), holdMs);
    return () => window.clearTimeout(id);
  }, [phase, leaving, reduced, steps, stepMs, holdMs]);
  return { phase, leaving };
}

export function useClock(steps: number, ms: number, reduced: boolean) {
  const [phase, setPhase] = useState(reduced ? steps - 1 : 0);
  useEffect(() => {
    if (reduced) {
      setPhase(steps - 1);
      return;
    }
    const id = window.setInterval(() => setPhase((n) => (n + 1) % steps), ms);
    return () => window.clearInterval(id);
  }, [reduced, steps, ms]);
  return phase;
}
