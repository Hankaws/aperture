#!/usr/bin/env node
/**
 * Fail a pull request that changes the product but adds no CHANGELOG.md line.
 *
 *   node scripts/check-changelog-line.mjs <base-sha> <head-sha>
 *
 * AGENTS.project.md says every pull request adds a line, and
 * `changelog.test.ts` checks the file's shape, but nothing checked that the
 * line exists: about one commit in seven that changed the product skipped it.
 * A change that truly needs none (a refactor nobody can see) says so with a
 * `No changelog: <reason>` line in a commit message.
 */
import { execFileSync } from "node:child_process";
import { isMainModule } from "./with-app-env.mjs";

/** Files a person using Aperture can notice. Tests, docs, scripts, CI and data refreshes cannot be. */
export function isProductFile(path) {
  if (/\.test\.(?:ts|tsx|mjs)$/.test(path)) return false;
  if (/(?:^|\/)[^/]*-data\.json$/.test(path)) return false;
  return /^(?:src|server|migrations|public)\//.test(path) || /^packages\/[^/]+\/src\//.test(path);
}

export function hasNoChangelogReason(messages) {
  return messages.some((m) => /^No changelog:\s*\S/im.test(m));
}

/**
 * @param {string[]} changed paths changed between base and head
 * @param {string[]} messages commit messages in the range
 * @returns {string[]} the product files that need a changelog line, empty when fine
 */
export function missingChangelog(changed, messages) {
  if (changed.includes("CHANGELOG.md") || hasNoChangelogReason(messages)) return [];
  return changed.filter(isProductFile);
}

export function report(files) {
  return [
    "This pull request changes the product but adds no line to CHANGELOG.md.",
    "",
    ...files.slice(0, 10).map((f) => `  ${f}`),
    ...(files.length > 10 ? [`  … and ${files.length - 10} more`] : []),
    "",
    "Add one line under `## Unreleased` in `### Added`, `### Changed` or `### Fixed`,",
    "written as what a user notices (see AGENTS.project.md, Every pull request adds a",
    "changelog line). If nobody using Aperture could notice the change, put",
    "`No changelog: <why>` on its own line in a commit message instead.",
  ].join("\n");
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

if (isMainModule(import.meta.url)) {
  const [base, head] = process.argv.slice(2);
  if (!base || !head) {
    console.error("usage: check-changelog-line.mjs <base-sha> <head-sha>");
    process.exit(2);
  }
  const changed = git("diff", "--name-only", `${base}...${head}`).split("\n").filter(Boolean);
  const messages = git("log", "--format=%B%x00", `${base}..${head}`).split("\0");
  const files = missingChangelog(changed, messages);
  if (files.length) {
    console.error(report(files));
    process.exit(1);
  }
}
