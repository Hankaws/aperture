/** Shape of the Agent Check Action measurement published at /proof. */
export type ProofJudgment =
  | "true-positive"
  | "false-positive"
  | "same-problem"
  | "fair-flag"
  | "uncertain"
  | "miss"
  | "not-checked"
  | "couldn't-run"
  | "";

export type ProofResults = {
  measuredOn: string;
  measuredZone: string;
  finishedAt: string;
  apertureSha: string;
  apertureVersion: string;
  testTimeoutMinutes: number;
  actionDefaultTestMinutes: number;
  dataset: number;
  sets: { "A-recent": number; "B-ci-failed": number };
  subsetSize: number;
  subsetDefinition: string;
  counts: {
    dataset: number;
    ran: number;
    fullyChecked: number;
    notChecked: number;
    couldntRun: number;
    red: number;
    clearFullyChecked: number;
    typesRan: number;
    testsRan: number;
    installFailed: number;
    in71: {
      total: number;
      ran: number;
      fullyChecked: number;
      notChecked: number;
      couldntRun: number;
      red: number;
      clearFullyChecked: number;
    };
    subset: {
      total: number;
      ran: number;
      fullyChecked: number;
      red: number;
      clear: number;
    };
  };
  headlines: {
    precisionCiPassing: { true: number; false: number; total: number };
    recallSubsetSameProblem: { caught: number; total: number };
    recall71SameProblem: { caught: number; ran: number; couldntRun: number; notChecked: number };
    checkPrecision: { true: number; total: number };
    checkRecall71: { caught: number; total: number };
    checkOnThisSet: { clear: number; look: number; red: number };
  };
  ciPassingReds: {
    slug: string;
    url: string;
    verdict: string;
    note: string;
    flags: string;
    detail: string;
  }[];
  sameProblem: { slug: string; url: string; scope: string; note: string; flags: string }[];
  subsetMisses: { slug: string; url: string; ciFailed: string; flags: string; note: string }[];
  otherReds: {
    slug: string;
    url: string;
    verdict: string;
    in71: boolean;
    inSubset: boolean;
    ciCategory: string;
    ciFailed: string;
    flags: string;
    note: string;
  }[];
  couldntRun: { slug: string; url: string; reason: string; ciCategory: string; in71: boolean }[];
  notChecked: {
    slug: string;
    url: string;
    reason: string | null;
    in71: boolean;
    ciCategory: string;
  }[];
  missCauses: { title: string; detail: string; fix: string }[];
  limits: string[];
  prs: {
    slug: string;
    url: string;
    title: string;
    set: string;
    agent: string;
    ciCategory: string;
    ciFailed: string;
    in71: boolean;
    inSubset: boolean;
    status: string;
    skipReason: string;
    actionVerdict: string | null;
    flags: string;
    checks: Record<string, string>;
    checkVerdict: string;
    checkFlags: string;
    installFailed: boolean;
    judgment: ProofJudgment;
    note: string;
  }[];
};

/**
 * Pull requests on /proof whose page has gone since they were measured, because the repository was deleted or
 * made private, with the day that was found. The row stays, since it was measured and the counts include it,
 * but it is no longer a link to a page that is not there.
 */
export const GONE: Readonly<Record<string, string>> = {
  "eric2umeh/frontbill#394": "2026-12-03",
  "Sweily-fr/NewbiV2#1686": "2026-12-08",
  "csorianoai/nadakki-dashboard#1367": "2026-12-09",
};

/** Where a pull request on /proof links to, or null when its page has gone. */
export function prHref(slug: string, url: string): string | null {
  return Object.hasOwn(GONE, slug) ? null : url;
}

/**
 * The static checks run again on the same pull requests with a later release, published beside the
 * measurement above. Tests are not run here, so its numbers are not the measurement's and are shown apart.
 */
export type ProofRecheck = {
  measuredOn: string;
  measuredZone: string;
  apertureSha: string;
  apertureVersion: string;
  agentCheckRelease: string;
  counts: {
    dataset: number;
    ran: number;
    checked: number;
    red: number;
    clear: number;
    clearWithLook: number;
    notChecked: number;
    tooLarge: number;
    nothingToCheck: number;
    couldntRun: number;
  };
  /**
   * Each red, with the check that was red and a reading of it: right, wrong (a false red, and what
   * fixes it), or caused by how this was measured.
   */
  reds: {
    slug: string;
    url: string;
    check: string;
    reading: "right" | "wrong" | "measurement";
    note: string;
  }[];
  /** False reds an earlier reading found, fixed before this run. */
  fixed: { slug: string; url: string; note: string }[];
  couldntRun: { slug: string; url: string; reason: string }[];
};
