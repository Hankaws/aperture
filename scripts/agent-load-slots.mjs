// Limit concurrent work inside the local stand-in. Queued HTTP requests
// are still open, but do not count as executing model calls.
export function modelSlots(limit) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError("Invalid model limit");
  const pending = new Set();
  let active = 0;
  function grant() {
    active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active--;
      const next = pending.values().next().value;
      if (next) next();
    };
  }
  return {
    get waiting() {
      return pending.size;
    },
    acquire(signal) {
      if (signal.aborted) return Promise.resolve(null);
      if (!limit || active < limit) return Promise.resolve(grant());
      return new Promise((resolve) => {
        const cancel = () => {
          pending.delete(start);
          resolve(null);
        };
        const start = () => {
          pending.delete(start);
          signal.removeEventListener("abort", cancel);
          resolve(grant());
        };
        pending.add(start);
        signal.addEventListener("abort", cancel, { once: true });
      });
    },
  };
}
