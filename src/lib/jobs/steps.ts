import type { Query } from "./retention.ts";
import type { Claim } from "./claim.ts";
import { MODEL_STEP } from "../agent/journal.ts";
import { openText, sealText } from "../security/at-rest.ts";

export type JobProgress = {
  /** Results of finished steps, by name (`journal.ts`). */
  steps: Map<string, unknown>;
  /** Seconds earlier servers ran this attempt. */
  ranSeconds: number;
  /** This attempt was already counted as a run on the account, for its own model. */
  counted: boolean;
  /** And for the project's second model. */
  secondCounted: boolean;
};

/** What earlier servers finished of a job this worker has just claimed. */
export async function loadProgress(query: Query, claim: Claim): Promise<JobProgress> {
  const [job] = await query(
    `select ran_seconds, run_counted, second_counted from user_jobs
      where id=$1 and user_id=$2 and status='running' and job_claimed_at=$3::timestamptz`,
    [claim.id, claim.userId, claim.claimedAt],
  );
  const rows = job
    ? await query(`select step, result from user_job_steps where job_id=$1`, [claim.id])
    : [];
  const steps = new Map<string, unknown>();
  try {
    for (const row of rows) steps.set(String(row.step), JSON.parse(openText(String(row.result))));
  } catch {
    // Saved under a key this server does not have. One missing step makes the later
    // ones answers to other questions, so start over.
    await dropSteps(query, claim);
    steps.clear();
  }
  return {
    steps,
    ranSeconds: Number(job?.ran_seconds ?? 0),
    counted: job?.run_counted === true,
    secondCounted: job?.second_counted === true,
  };
}

/**
 * Saves one finished step, only while this worker holds the job. The row lock keeps
 * the job from being stopped or handed over between the check and the insert. A step
 * that an earlier server left behind and this run had no use for can have its name:
 * the newer one takes its place.
 */
export async function saveStep(
  query: Query,
  claim: Claim,
  step: string,
  result: unknown,
): Promise<boolean> {
  const rows = await query(
    `with held as (
       select id from user_jobs
       where id=$1 and user_id=$2 and status='running' and job_claimed_at=$3::timestamptz
       for share
     )
     insert into user_job_steps (job_id, step, result) select id, $4, $5 from held
     on conflict (job_id, step) do update set result=excluded.result, saved_at=now()
     returning step`,
    [claim.id, claim.userId, claim.claimedAt, step, sealText(JSON.stringify(result ?? null))],
  );
  return rows.length === 1;
}

/** Forgets the steps, so the next attempt starts from the beginning. */
export async function dropSteps(query: Query, claim: Claim): Promise<void> {
  await query(
    `delete from user_job_steps s using user_jobs j
      where j.id=s.job_id and j.id=$1 and j.user_id=$2 and j.status='running'
        and j.job_claimed_at=$3::timestamptz`,
    [claim.id, claim.userId, claim.claimedAt],
  );
}

/** Remembers that a model of this attempt was counted on the account, for the server after this one. */
export async function markCounted(
  query: Query,
  claim: Claim,
  model: "first" | "second",
): Promise<void> {
  await query(
    `update user_jobs set ${model === "first" ? "run_counted" : "second_counted"}=true
      where id=$1 and user_id=$2 and status='running' and job_claimed_at=$3::timestamptz`,
    [claim.id, claim.userId, claim.claimedAt],
  );
}

export const modelSteps = (steps: ReadonlyMap<string, unknown>) =>
  [...steps.keys()].filter((step) => step.startsWith(MODEL_STEP)).length;
