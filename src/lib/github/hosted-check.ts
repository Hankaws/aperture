/**
 * The hosted check on pull requests, the parts without a server: what GitHub's message says, and
 * the words that go back on the pull request. `hosted-check.server.ts` does the work.
 *
 * It runs the checks of `/check` (`public-check.ts`) on every push, in private repositories too,
 * and answers with a commit status. Nothing of the project is installed or run, so Types and the
 * tests are always named as not run: Agent Check does those in the repository's own CI.
 */
import type { CheckRow } from "../workspace/checks.ts";
import { isRecord } from "../guards.ts";
import { asWritten } from "./as-written.ts";
import { headline, verdictOf, verdictSentence } from "./check-summary.ts";

/** The status on the commit, and what a repository's rule asks for by name. */
export const HOSTED_CONTEXT = "Aperture hosted check";
export const HOSTED_RULESET = "Aperture hosted check";
export const HOSTED_HOOK_PATH = "/api/github/hook";
/** GitHub cuts a status's description off here. */
const DESCRIPTION = 140;
const FINDINGS = 5;

/** The state of a commit status, but for "pending". */
export type HostedState = "success" | "failure" | "error";
export type HostedResult = { state: HostedState; summary: string };

export type HostedRepo = {
  id: string;
  repo: string;
  /** The default branch takes no merge without a green check. */
  blocks: boolean;
  pulls: HostedPull[];
};
export type HostedPull = {
  number: number;
  state: HostedState | "running";
  summary: string;
  at: string;
};

export type PullEvent = {
  repoId: number;
  repo: string;
  private: boolean;
  number: number;
  headSha: string;
};

const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
export const isRepoName = (name: string) =>
  REPO.test(name) && !name.split("/").some((part) => part === "." || part === "..");

/** A pull request whose code is new, from GitHub's message; null for every other message. */
export function pullEvent(event: string | null, payload: unknown): PullEvent | null {
  if (event !== "pull_request" || !isRecord(payload)) return null;
  const { action, number, repository, pull_request: pull, changes } = payload;
  const fresh =
    action === "opened" ||
    action === "reopened" ||
    action === "synchronize" ||
    // Against another branch it is another diff. A new title or description is not.
    (action === "edited" && isRecord(changes) && isRecord(changes.base));
  if (!fresh || !isRecord(repository) || !isRecord(pull) || !isRecord(pull.head)) return null;
  const headSha = pull.head.sha;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1) return null;
  if (typeof headSha !== "string" || !/^[0-9a-f]{40}$/.test(headSha)) return null;
  if (
    typeof repository.id !== "number" ||
    !Number.isSafeInteger(repository.id) ||
    repository.id < 1 ||
    typeof repository.full_name !== "string"
  )
    return null;
  if (!isRepoName(repository.full_name)) return null;
  return {
    repoId: repository.id,
    repo: repository.full_name,
    private: repository.private !== false,
    number,
    headSha,
  };
}

const CODE = /\.(?:[cm]?[jt]sx?|json)$/i;

/**
 * What the rows come to on GitHub. Green is only for a change whose code was all read: what the
 * check left out is an error there, which a rule holds back as it does a red one, and what it
 * never runs is named beside the green.
 */
export function hostedResult(rows: CheckRow[], notChecked: readonly string[]): HostedResult {
  if (verdictOf(rows) === "red")
    return { state: "failure", summary: verdictSentence(rows).headline };
  const unread = notChecked.filter((path) => CODE.test(path)).length;
  if (unread > 0)
    return {
      state: "error",
      summary: `Not a pass: ${unread} changed ${unread === 1 ? "file" : "files"} could not be read here. Agent Check in your own CI reads all of them.`,
    };
  if (rows.length === 0) return { state: "success", summary: "No code in this change to check" };
  const skipped = rows.filter((row) => row.status === "skip").map((row) => row.label);
  return {
    state: "success",
    summary: `${headline(rows)}${skipped.length > 0 ? `. Not run here: ${skipped.join(", ")}` : ""}`,
  };
}

export function statusDescription(summary: string): string {
  const chars = Array.from(summary.replace(/\s+/g, " ").trim());
  return chars.length > DESCRIPTION
    ? `${chars
        .slice(0, DESCRIPTION - 1)
        .join("")
        .trimEnd()}…`
    : chars.join("");
}

function line(text: string, max: number): string {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return asWritten(chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join(""));
}

/** The comment on the pull request: one, written over after each push. */
export function hostedComment(input: {
  result: HostedResult;
  rows: CheckRow[];
  headSha: string;
  site: string;
  /** The whole result, for a repository everyone can see. */
  link: string | null;
}): string {
  const { result, rows, headSha, site, link } = input;
  const found = [
    ...rows.filter((row) => row.status === "fail"),
    ...rows.filter((row) => row.status === "warn"),
  ];
  const lines = [
    `**Aperture hosted check: ${line(result.summary, 300)}**`,
    ...(found.length > 0 ? [""] : []),
    ...found
      .slice(0, FINDINGS)
      .map(
        (row) =>
          `- ${row.status === "fail" ? "✗" : "!"} **${line(row.label, 80)}**: ${line(row.detail, 400)}`,
      ),
    ...(found.length > FINDINGS ? [`- ${found.length - FINDINGS} more.`] : []),
    "",
    `Checked at ${headSha.slice(0, 7)}. ${link ? `[See the full check](${link}) · ` : ""}[Aperture](${site})`,
    "",
  ];
  return lines.join("\n");
}
