/**
 * A line for /check that says what the pull request's own CI did on the head
 * commit, so Aperture's verdict is never read as covering jobs it did not run.
 * Also a look when the description claims the tests pass and that CI is
 * failing. Nothing here fetches: `ci.ts` already turns GitHub's payload into
 * checks, and the server reads them.
 */
import { overallState, type CiCheck, type CiOverall } from "./ci.ts";

const OWN = /aperture/i;
const NAME_LIMIT = 4;

export type PrCi = {
  /** One sentence: how the pull request's own CI went, and that Aperture did not run it. */
  line: string;
  overall: CiOverall | "error";
  failing: string[];
};

function others(checks: CiCheck[]): CiCheck[] {
  return checks.filter((check) => !OWN.test(check.name));
}

function listed(names: string[]): string {
  const shown = names.slice(0, NAME_LIMIT);
  const extra = names.length - shown.length;
  return shown.join(", ") + (extra > 0 ? ` and ${extra} more` : "");
}

function failingCount(n: number): string {
  return `${n} failing`;
}

/**
 * The sentence under the verdict. Failures are named; a success or an empty
 * run still says Aperture did not run those checks.
 */
export function prCiLine(checks: CiCheck[]): PrCi {
  const visible = others(checks);
  const failing = visible.filter((check) => check.state === "failure").map((check) => check.name);
  const pending = visible.filter((check) => check.state === "pending").map((check) => check.name);
  const overall = overallState(visible);
  if (overall === "none")
    return {
      line: "This PR has no CI checks on the head commit. Aperture didn't run tests or types here.",
      overall,
      failing: [],
    };
  if (overall === "failure") {
    const still = pending.length > 0 ? `, ${pending.length} still running` : "";
    return {
      line: `This PR's CI: ${failingCount(failing.length)} (${listed(failing)})${still}. Aperture didn't run those.`,
      overall,
      failing,
    };
  }
  if (overall === "pending")
    return {
      line: `This PR's CI: still running${pending.length > 0 ? ` (${listed(pending)})` : ""}. Aperture didn't run those.`,
      overall,
      failing: [],
    };
  return {
    line: "This PR's CI: passing. Aperture didn't run those checks.",
    overall,
    failing: [],
  };
}

/** When GitHub's check-runs or statuses could not be read. */
export function prCiUnread(): PrCi {
  return {
    line: "This PR's CI couldn't be read from GitHub. Aperture didn't run those checks.",
    overall: "error",
    failing: [],
  };
}

/**
 * Whether the pull request's description claims the tests, types or CI already
 * passed. Conservative: a checked box or a plain sentence, not a wish or a plan.
 */
export function claimsTestsPass(body: string): boolean {
  const text = body.replace(/\r\n?/g, "\n");
  if (
    /-\s\[[xX]\][^\n]{0,80}\b(?:tests?(?:\s+pass(?:ed|es)?)?|tested|type-?checks?|ci\s+pass)/i.test(
      text,
    )
  )
    return true;
  return (
    /(?:^|[.!?]\s+)(?:all\s+(?:the\s+)?|the\s+)?(?:tests?|type-?checks?|typechecks?|ci|checks?)\s+(?:all\s+)?(?:pass(?:ed|es)?|succeed(?:ed)?|are\s+green|is\s+green|are\s+passing|is\s+passing)\b/i.test(
      text,
    ) ||
    /(?:^|[.!?]\s+)(?:all\s+)?(?:tests?|type-?checks?|ci)\s+(?:and\s+(?:tests?|type-?checks?|ci)\s+)?pass(?:ed|es)?\b/i.test(
      text,
    )
  );
}

/**
 * A look when the description says the tests (or CI) pass, but the pull
 * request's own CI is failing. Null when there is no such claim, or CI is not
 * failing (or could not be read).
 */
export function claimsVsCi(
  body: string,
  ci: PrCi,
): { id: "claims"; label: "Description"; status: "warn"; detail: string } | null {
  if (!claimsTestsPass(body) || ci.overall !== "failure") return null;
  const names = ci.failing.length > 0 ? ` (${listed(ci.failing)})` : "";
  return {
    id: "claims",
    label: "Description",
    status: "warn",
    detail: `The pull request says the tests pass, but its own CI is failing${names}. Aperture didn't run those checks.`,
  };
}

/** The head commit SHA as the pull request's page spells it, when it does. */
export function headShaFromPage(html: string): string | null {
  return /"headSha":"([a-f0-9]{40})"/.exec(html)?.[1] ?? null;
}
