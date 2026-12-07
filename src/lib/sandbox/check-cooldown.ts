/**
 * The deployment check's last answer. Each real check starts a billed
 * sandbox, so one runs at most every COOLDOWN_MS, and calls in between get
 * the last answer. A check that is still running is shared by the calls that
 * arrive meanwhile. `claim` asks every server copy at once (the shared rate
 * limit); when another copy ran a check within the cooldown, this one answers
 * 429 rather than start a second sandbox.
 */
export const COOLDOWN_MS = 10 * 60_000;

export type CheckAnswer = { status: number; body: Record<string, unknown> };

export const RAN_ELSEWHERE: CheckAnswer = {
  status: 429,
  body: {
    ok: false,
    error: "A check ran on another server in the last ten minutes. Try again later.",
  },
};

export function checkCooldown(
  now: () => number = Date.now,
  claim: () => Promise<boolean> = async () => true,
) {
  let last: { at: number; answer: Promise<CheckAnswer> } | null = null;
  return (run: () => Promise<CheckAnswer>): Promise<CheckAnswer & { cached: boolean }> => {
    if (last && now() - last.at < COOLDOWN_MS) {
      return last.answer.then((answer) => ({ ...answer, cached: true }));
    }
    const answer = claim().then((mine) => (mine ? run() : RAN_ELSEWHERE));
    const entry = { at: now(), answer };
    last = entry;
    // A check that threw, or that another copy ran, must not hold this copy's next call for ten minutes.
    const forget = () => {
      if (last === entry) last = null;
    };
    answer.then((a) => a === RAN_ELSEWHERE && forget(), forget);
    return answer.then((a) => ({ ...a, cached: false }));
  };
}
