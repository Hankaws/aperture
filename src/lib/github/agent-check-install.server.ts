/** The authenticated install flow, isolated from transport for mock-API tests. */
import {
  AGENT_CHECK_WORKFLOW_PATH,
  branchNameOk,
  checkOffer,
  installOf,
  LOCKFILES,
  workflowToCommit,
  type Install,
} from "./agent-check-workflow.ts";

export const AGENT_CHECK_BRANCH = "aperture/agent-check";

export type OpenAgentCheckResult =
  | { ok: true; url: string; pull?: number; already?: boolean }
  | { ok: false; kind: "connect" | "send"; error: string };

type Input = { owner: string; repo: string; branch: string; install: Install };
type Call = (
  url: string,
  init?: { method?: string; body?: string },
) => Promise<{ status: number; body: unknown }>;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const sha = (value: unknown) =>
  typeof value === "string" && /^[0-9a-f]{40}$/.test(value) ? value : null;
const slug = (value: string) =>
  /^[A-Za-z0-9_.-]{1,100}$/.test(value) && ![".", ".."].includes(value);
const encodedBranch = (branch: string) => branch.split("/").map(encodeURIComponent).join("/");
const manual = (error: string): OpenAgentCheckResult => ({ ok: false, kind: "send", error });
const changed = () =>
  manual(
    "The repository branch changed. Check the pull request again before setting up Agent Check.",
  );
const collision = () =>
  manual(
    "The setup branch already exists with different changes. Aperture will not reuse or overwrite it. Review it on GitHub or add the workflow manually.",
  );

export async function installAgentCheck(data: Input, call: Call): Promise<OpenAgentCheckResult> {
  const { owner, repo, branch } = data;
  if (!slug(owner) || !slug(repo) || !branchNameOk(branch) || branch === AGENT_CHECK_BRANCH)
    return manual("That repository or branch name is not valid.");
  const full = `${owner}/${repo}`;
  const root = `https://api.github.com/repos/${full}`;
  const github = `https://github.com/${full}`;
  const post = (path: string, body: unknown) =>
    call(root + path, { method: "POST", body: JSON.stringify(body) });
  const sameRepo = (value: unknown) =>
    typeof value === "string" && value.toLowerCase() === full.toLowerCase();
  const getRef = (name: string) => call(`${root}/git/ref/heads/${encodedBranch(name)}`);
  const refSha = (result: Awaited<ReturnType<Call>>, name: string) =>
    result.status === 200 &&
    record(result.body).ref === `refs/heads/${name}` &&
    record(record(result.body).object).type === "commit"
      ? sha(record(record(result.body).object).sha)
      : null;
  const validPull = (body: unknown, head: string, base: string): OpenAgentCheckResult | null => {
    const pr = record(body);
    const h = record(pr.head);
    const b = record(pr.base);
    const number = pr.number;
    if (
      pr.state !== "open" ||
      typeof number !== "number" ||
      !Number.isSafeInteger(number) ||
      number < 1 ||
      h.ref !== AGENT_CHECK_BRANCH ||
      h.sha !== head ||
      !sameRepo(record(h.repo).full_name) ||
      b.ref !== branch ||
      b.sha !== base ||
      !sameRepo(record(b.repo).full_name)
    )
      return null;
    const expected = `${github}/pull/${number}`;
    if (typeof pr.html_url !== "string" || pr.html_url.toLowerCase() !== expected.toLowerCase())
      return null;
    return { ok: true, url: expected, pull: number };
  };

  try {
    const info = await call(root);
    const about = record(info.body);
    const offer = checkOffer(info.status, record(about.permissions).push === true);
    if (offer === "connect")
      return { ok: false, kind: "connect", error: "GitHub rejected that token. Connect it again." };
    if (offer === "send") return manual("This token cannot change that repository.");
    if (!sameRepo(about.full_name) || about.default_branch !== branch) return changed();

    const base = refSha(await getRef(branch), branch);
    if (!base) return changed();
    const path = AGENT_CHECK_WORKFLOW_PATH;
    // Inspect the immutable base we will actually build the tree from. A
    // branch-name lookup followed by a ref lookup could miss a new workflow.
    const present = await call(`${root}/contents/${path}?ref=${base}`);
    if (present.status === 200) {
      const file = record(present.body);
      if (file.type !== "file" || file.path !== path)
        return manual(
          "Something already exists at the workflow path. Review it on GitHub before adding a check.",
        );
      // An existing (possibly customized) workflow is not proof it is installed
      // or correct. Leave it untouched and give the user its file to inspect.
      return { ok: true, url: `${github}/blob/${encodedBranch(branch)}/${path}`, already: true };
    }
    if (present.status !== 404)
      return manual("Could not verify the repository's workflow path. Nothing was changed.");

    const parent = await call(`${root}/git/commits/${base}`);
    const baseTree = sha(record(record(parent.body).tree).sha);
    if (parent.status !== 200 || record(parent.body).sha !== base || !baseTree) return changed();

    // The public check may have read a PR head or fork with a different
    // package manager. Verify the requested template against the pinned
    // default branch, not metadata supplied by the client.
    const treeEntries = async (id: string) => {
      const response = await call(`${root}/git/trees/${id}`);
      const body = record(response.body);
      if (
        response.status !== 200 ||
        body.sha !== id ||
        body.truncated !== false ||
        !Array.isArray(body.tree)
      )
        return null;
      const entries = body.tree.map(record);
      const names = new Set<string>();
      for (const entry of entries) {
        const name = entry.path;
        const typeMatches =
          (entry.type === "tree" && entry.mode === "040000") ||
          (entry.type === "blob" && ["100644", "100755", "120000"].includes(String(entry.mode))) ||
          (entry.type === "commit" && entry.mode === "160000");
        if (
          typeof name !== "string" ||
          !name ||
          name.includes("/") ||
          names.has(name) ||
          !sha(entry.sha) ||
          !typeMatches
        )
          return null;
        names.add(name);
      }
      return entries;
    };
    const entries = await treeEntries(baseTree);
    if (!entries)
      return manual("Could not verify the default branch's files. Review the workflow manually.");

    // A contents 404 isn't enough if a parent path is a blob, symlink or
    // submodule. Only create beneath absent or verified directory trees.
    let directory = entries;
    for (const name of [".github", "workflows"]) {
      const matches = directory.filter((entry) => entry.path === name);
      if (matches.length === 0) {
        directory = [];
        break;
      }
      const [entry] = matches;
      const id = sha(entry?.sha);
      if (matches.length !== 1 || entry?.type !== "tree" || entry.mode !== "040000" || !id)
        return manual(
          "The workflow's parent path is not a directory. Review it on GitHub; nothing was changed.",
        );
      const children = await treeEntries(id);
      if (!children)
        return manual("Could not verify the workflow's parent directory. Nothing was changed.");
      directory = children;
    }
    if (directory.some((entry) => entry.path === path.split("/").at(-1)))
      return manual(
        "Something already exists at the workflow path. Review it on GitHub before adding a check.",
      );
    const regularFiles = entries.filter(
      (entry) => entry.type === "blob" && ["100644", "100755"].includes(String(entry.mode)),
    );
    const pkg = entries.find((entry) => entry.path === "package.json");
    let packageJson: string | undefined;
    if (pkg) {
      const pkgSha = sha(pkg.sha);
      if (
        !pkgSha ||
        !regularFiles.some((entry) => entry.path === "package.json" && entry.sha === pkgSha) ||
        typeof pkg.size !== "number" ||
        pkg.size > 1_000_000
      )
        return manual(
          "Could not verify package.json on the default branch. Review the workflow manually.",
        );
      const response = await call(`${root}/git/blobs/${pkgSha}`);
      const file = record(response.body);
      if (
        response.status !== 200 ||
        file.sha !== pkgSha ||
        file.encoding !== "base64" ||
        typeof file.content !== "string" ||
        file.content.length > 1_400_000
      )
        return manual(
          "Could not verify package.json on the default branch. Review the workflow manually.",
        );
      packageJson = Buffer.from(file.content, "base64").toString("utf8");
    }
    const lockfiles = LOCKFILES.map(([name]) => name).filter((name) =>
      entries.some((entry) => entry.path === name),
    );
    if (lockfiles.some((name) => !regularFiles.some((entry) => entry.path === name)))
      return manual(
        "A package lockfile on the default branch is not a regular file. Review the workflow manually.",
      );
    const baseInstall = installOf(packageJson, lockfiles);
    if (workflowToCommit(baseInstall) !== workflowToCommit(data.install))
      return manual(
        "The default branch's package setup differs from this pull request. Review the workflow against the default branch before installing.",
      );

    const blob = await post("/git/blobs", {
      content: workflowToCommit(baseInstall),
      encoding: "utf-8",
    });
    const blobSha = sha(record(blob.body).sha);
    if (blob.status !== 201 || !blobSha) return manual("GitHub did not take the check.");
    const tree = await post("/git/trees", {
      base_tree: baseTree,
      tree: [{ path, mode: "100644", type: "blob", sha: blobSha }],
    });
    const treeSha = sha(record(tree.body).sha);
    if (tree.status !== 201 || !treeSha) return manual("GitHub did not take the check.");

    const commit = await post("/git/commits", {
      message: "Check every pull request with Aperture",
      tree: treeSha,
      parents: [base],
    });
    const createdSha = sha(record(commit.body).sha);
    if (commit.status !== 201 || !createdSha) return manual("GitHub did not take the check.");
    const created = await post("/git/refs", {
      ref: `refs/heads/${AGENT_CHECK_BRANCH}`,
      sha: createdSha,
    });
    if (created.status !== 201 && created.status !== 422)
      return manual("Could not open the branch.");

    const head = refSha(await getRef(AGENT_CHECK_BRANCH), AGENT_CHECK_BRANCH);
    if (!head || (created.status === 201 && head !== createdSha)) return collision();
    // A 422 isn't proof of an existing installation. Only reuse a commit
    // whose single parent is the observed base and whose entire tree is the
    // exact expected tree, not just a file with a matching name.
    const actual = await call(`${root}/git/commits/${head}`);
    const actualCommit = record(actual.body);
    const parents = actualCommit.parents;
    if (
      actual.status !== 200 ||
      actualCommit.sha !== head ||
      record(actualCommit.tree).sha !== treeSha ||
      !Array.isArray(parents) ||
      parents.length !== 1 ||
      record(parents[0]).sha !== base
    )
      return collision();

    // GitHub opens pull requests by ref, not a pinned SHA. Recheck both refs
    // immediately before the write; validate the returned PR too. External
    // concurrent mutations cannot be made atomic through this API.
    const latest = await call(root);
    const latestRepo = record(latest.body);
    if (
      latest.status !== 200 ||
      !sameRepo(latestRepo.full_name) ||
      latestRepo.default_branch !== branch ||
      record(latestRepo.permissions).push !== true
    )
      return changed();
    if (refSha(await getRef(branch), branch) !== base) return changed();
    if (refSha(await getRef(AGENT_CHECK_BRANCH), AGENT_CHECK_BRANCH) !== head) return collision();

    const pr = await post("/pulls", {
      title: "Check every pull request with Aperture",
      head: AGENT_CHECK_BRANCH,
      base: branch,
      body: "Adds Aperture Agent Check. Each pull request gets annotations and a check result in the run summary, with a read-only workflow token.\n\nOpened from Aperture.",
    });
    if (pr.status === 201) {
      return (
        validPull(pr.body, head, base) ??
        manual(
          "GitHub opened a pull request that does not match the verified setup. Review it on GitHub before merging.",
        )
      );
    }
    if (pr.status === 422) {
      const query = new URLSearchParams({
        head: `${owner}:${AGENT_CHECK_BRANCH}`,
        base: branch,
        state: "open",
      });
      const open = await call(`${root}/pulls?${query.toString()}`);
      const matches =
        open.status === 200 && Array.isArray(open.body)
          ? open.body.map((item) => validPull(item, head, base)).filter((item) => item !== null)
          : [];
      if (matches.length === 1) return matches[0]!;
    }
    return manual(
      "The verified setup branch is there, but its pull request was not confirmed. Review it on GitHub or add the workflow manually.",
    );
  } catch {
    return manual(
      "Could not reach GitHub to complete setup. Review the workflow on GitHub before trying again.",
    );
  }
}
