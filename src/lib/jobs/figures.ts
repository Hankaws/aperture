import type { Query } from "./retention.ts";
import type { Claim } from "./claim.ts";
import { figuresFrom } from "../agent/figures.ts";

/**
 * What a job has used, saved with it as it runs. It counts on from `saved`, which earlier
 * servers and attempts left. A job that was stopped still takes it in: what was used by
 * then was used.
 */
export function jobFigures(query: Query, claim: Claim, saved: unknown) {
  const started = Date.now();
  const { models: before = [], ms: ran = 0 } = figuresFrom(saved) ?? {};
  let models = before;
  let last = Promise.resolve();
  const write = async () => {
    if (!models.length) return;
    const figures = JSON.stringify({ models, ms: ran + Date.now() - started });
    // One that waits to run again has a new worker soon, which counts on from what is there.
    await query(
      `update user_jobs set figures=$4::jsonb
        where id=$1 and user_id=$2 and job_claimed_at=$3::timestamptz and status<>'queued'`,
      [claim.id, claim.userId, claim.claimedAt, figures],
    );
  };
  return {
    before,
    /** Saves these, or the last ones again with the time that has passed. No job fails over it. */
    save(now = models): Promise<void> {
      models = now;
      return (last = last.then(write).catch(() => undefined));
    },
  };
}
