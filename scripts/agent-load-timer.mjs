// Local experiment. Keep one full pause between accelerated ticks and
// reserve room for a full 50-job batch when sampling the stand-in.
export async function pauseTimer({ base, queued, accelerated, active, limit, sleep }) {
  if (accelerated || queued !== 50 || base < 1000 || limit === 0) {
    await sleep(base);
    return false;
  }
  let elapsed = Math.ceil(base / 2);
  await sleep(elapsed);
  while (elapsed < base) {
    if (active() + 50 <= limit) return true;
    const step = Math.min(100, base - elapsed);
    await sleep(step);
    elapsed += step;
  }
  return false;
}
