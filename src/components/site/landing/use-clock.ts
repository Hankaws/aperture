import { useEffect, useState } from "react";

/** Plays from the start and stays on the last step. Reduced motion starts there. */
export function usePlay(steps: number, ms: number, reduced: boolean) {
  const [phase, setPhase] = useState(reduced ? steps - 1 : 0);
  useEffect(() => {
    if (reduced) {
      setPhase(steps - 1);
      return;
    }
    if (phase >= steps - 1) return;
    const id = window.setTimeout(() => setPhase((n) => Math.min(steps - 1, n + 1)), ms);
    return () => window.clearTimeout(id);
  }, [phase, reduced, steps, ms]);
  return phase;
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
