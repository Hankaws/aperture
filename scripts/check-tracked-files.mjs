// Files git must never track in this repository, read from `git ls-files -s`:
// installed dependencies, build output, and symlinks that only mean something
// on one machine. A Grok export once committed `node_modules` as a symlink to
// /home/user/aperture/node_modules (pull request #408): `.gitignore` said
// `node_modules/`, and a trailing slash matches only directories, so a symlink
// of that name was never ignored.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SYMLINK = "120000";

/** @typedef {{ mode: string, sha: string, path: string }} Entry */

/** @param {string} out `git ls-files -s` output */
export function parseLsFiles(out) {
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [meta, path] = line.split("\t");
      const [mode, sha] = meta.split(" ");
      return { mode, sha, path };
    });
}

/**
 * @param {Entry[]} entries
 * @param {(sha: string) => string} readBlob contents of a blob (a symlink's target)
 * @returns {string[]} one sentence per problem, each naming what to do
 */
export function findProblems(entries, readBlob) {
  const problems = [];
  for (const { mode, sha, path } of entries) {
    if (path.split("/").includes("node_modules")) {
      problems.push(
        `${path} is tracked: node_modules is installed by \`npm ci\`, never committed. Run \`git rm --cached ${path}\`; .gitignore already lists node_modules.`,
      );
    } else if (path.startsWith(".vercel/")) {
      problems.push(
        `${path} is tracked: build output is not committed (AGENTS.project.md, Build output is not committed). Run \`git rm -r --cached .vercel\`.`,
      );
    }
    if (mode === SYMLINK) {
      const target = readBlob(sha);
      if (target.startsWith("/")) {
        problems.push(
          `${path} is a symlink to ${target}, a path that exists on one machine only. Remove it, or make the link relative.`,
        );
      }
    }
  }
  return problems;
}

export function trackedProblems(cwd) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
  return findProblems(parseLsFiles(git("ls-files", "-s")), (sha) => git("cat-file", "blob", sha));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = trackedProblems(process.cwd());
  for (const p of problems) console.error(p);
  process.exit(problems.length ? 1 : 0);
}
