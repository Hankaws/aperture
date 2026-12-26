/** The sample project name and its plain starter tasks. Kept apart from the
 * sample project files (demo-repo.ts) so a page that only needs the name
 * does not download every demo file. */
export const DEMO_WORKSPACE_NAME = "harbor-api";

/** Plain demo tasks for the empty start. The held-back example stays in Composer. */
export const DEMO_PLAIN_EXAMPLES = [
  "Fix the off-by-one in listTasks",
  "Return 404 from getTask when the id is missing",
  "Reject titles longer than 80 characters",
] as const;
