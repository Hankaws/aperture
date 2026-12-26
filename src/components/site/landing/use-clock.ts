import { useEffect, useState } from "react";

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
