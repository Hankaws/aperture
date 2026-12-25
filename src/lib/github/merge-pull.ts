/**
 * Merge a pull request as this project knows it. GitHub is told the commit the
 * editor is at, and refuses when others came after it: what goes in is what the
 * person who pressed Merge had in front of them.
 */
export async function mergePull(
  github: (
    url: string,
    init: { method: string; body: string },
  ) => Promise<{ status: number; body: unknown }>,
  pull: { repo: string; number: number; title: string; sha?: string },
): Promise<{ ok: true; sha: string } | { ok: false; error: string }> {
  // A tab opened before this was sent, or a project saved long ago, has no commit to name.
  const sha = pull.sha && /^[0-9a-f]{40}$/i.test(pull.sha) ? pull.sha : undefined;
  const merged = await github(
    `https://api.github.com/repos/${pull.repo}/pulls/${pull.number}/merge`,
    {
      method: "PUT",
      body: JSON.stringify({ commit_title: pull.title, merge_method: "merge", sha }),
    },
  );
  const said = merged.body as { sha?: string } | null;
  if (merged.status === 200) return { ok: true, sha: String(said?.sha ?? "") };
  return { ok: false, error: refusal(merged.status, pull.number) };
}

function refusal(status: number, number: number): string {
  if (status === 404) return "That pull request is gone.";
  if (status === 405) return "That pull request cannot be merged yet.";
  if (status === 409)
    return `Pull request #${number} has commits that are not in your project. Look at them on GitHub, and merge it there.`;
  return `GitHub returned ${status}.`;
}
