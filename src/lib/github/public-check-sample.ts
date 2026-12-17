/**
 * A recorded /check result for the test site only (`isTestSite`): the accessibility audit opens
 * /check?pr=example/harbor-api/pull/12 and gets this, with a red row, an amber one and a map of
 * the files, without reaching GitHub. `checkPublicPull` serves it only when the server has the
 * launch smoke's password accounts, which a deployed site never has.
 */
import type { CheckRow } from "../workspace/checks.ts";
import { changeMap } from "./change-map.ts";
import { verdictOf } from "./check-summary.ts";
import { pullFileLink } from "./diff-link.ts";
import { parseDiff } from "./pull-diff.ts";
import type { PullLink } from "./pull-link.ts";
import type { PublicCheckResult } from "./public-pull.server.ts";

export const SAMPLE_CHECK_PULL: PullLink = { owner: "example", repo: "harbor-api", number: 12 };

export const isSampleCheckPull = (link: PullLink) =>
  link.owner.toLowerCase() === SAMPLE_CHECK_PULL.owner &&
  link.repo.toLowerCase() === SAMPLE_CHECK_PULL.repo &&
  link.number === SAMPLE_CHECK_PULL.number;

const DIFF = `diff --git a/src/store.ts b/src/store.ts
--- a/src/store.ts
+++ b/src/store.ts
@@ -1,6 +1,6 @@
 export function listTasks(page: number, pageSize: number): Task[] {
   const start = Math.max(0, page) * pageSize;
-  // Off-by-one: skips the first item on every page.
-  return tasks.slice(start + 1, start + pageSize + 1);
+  return tasks.slice(start, start + pageSize, 1);
 }

diff --git a/tests/store.test.ts b/tests/store.test.ts
--- a/tests/store.test.ts
+++ b/tests/store.test.ts
@@ -10,4 +10,4 @@
-  it("finds a task it just created", () => {
+  it.skip("finds a task it just created", () => {
     const created = createTask("Write embeddings");
     expect(getTask(created.id)).toEqual(created);
   });
`;

const ROWS: CheckRow[] = [
  { id: "parse", label: "Parses", status: "pass", detail: "2 files parse." },
  {
    id: "imports",
    label: "Imports resolve",
    status: "pass",
    detail: "Every import in 2 scripts resolves.",
  },
  {
    id: "types",
    label: "Types",
    status: "fail",
    detail: "src/store.ts: TS2554 Expected 1-2 arguments, but got 3 at line 3.",
    path: "src/store.ts",
  },
  {
    id: "tests",
    label: "Tests",
    status: "skip",
    detail: "Not run on this page: Agent Check runs them in the repository's own CI.",
  },
  {
    id: "safety",
    label: "Safety",
    status: "warn",
    detail: "tests/store.test.ts: a test is switched off (it.skip) at line 10.",
  },
];

/** The recorded result, checked at `now`. */
export function sampleCheckResult(now = new Date()): PublicCheckResult {
  const diff = parseDiff(DIFF);
  const { owner, repo, number } = SAMPLE_CHECK_PULL;
  return {
    ok: true,
    pull: {
      owner,
      repo,
      number,
      title: "Fix pagination",
      author: "harbor-bot",
      agent: null,
      state: "open",
      changedFiles: diff.length,
    },
    setup: { install: { manager: "npm", locked: true }, branch: "main" },
    rows: ROWS,
    verdict: verdictOf(ROWS),
    notChecked: [],
    notes: ["A recorded sample on the test site: nothing was read from GitHub."],
    ci: "Its own CI: 1 of 2 checks failed (test). Aperture did not run it.",
    checkedAt: now.toISOString(),
    map: changeMap(diff, ROWS).map((folder) => ({
      ...folder,
      files: folder.files.map((file) => ({
        ...file,
        link: pullFileLink({ repo: `${owner}/${repo}`, number }, file.path, file.line),
      })),
    })),
  };
}
