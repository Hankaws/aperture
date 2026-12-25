/**
 * Phase 8.5: a release candidate review that reads only the repository and its git history.
 *
 * It compares the last release tag with a candidate ref (commits, files, and the high-risk areas
 * among them), checks that package.json and package-lock.json agree and that every locked
 * registry package has an integrity hash, looks at what a repeatable install and a publishable
 * package need, and drafts release notes from the "## Unreleased" part of CHANGELOG.md.
 *
 * Everything here is pure: the caller reads git and the files and passes them in. Nothing here
 * writes a file, changes a version, makes a tag, or contacts a registry.
 * docs/phase-8-release-candidate.md.
 */

import { GROUPS, parseChangelog, type ChangeGroup } from "../changelog.ts";

export type Level = "block" | "warn" | "info";

export type Finding = {
  level: Level;
  /** Which review the finding belongs to. */
  area: "compare" | "dependencies" | "reproducibility" | "notes";
  code: string;
  message: string;
};

export type ChangedFile = {
  /** Git's status letter: A, M, D, R… */
  status: string;
  path: string;
};

export type Commit = { sha: string; subject: string };

export type RiskArea =
  "migrations" | "auth and security" | "billing" | "workflows" | "public packages" | "dependencies";

export const RISK_AREAS: readonly RiskArea[] = [
  "migrations",
  "auth and security",
  "billing",
  "workflows",
  "public packages",
  "dependencies",
];

/** Which high-risk areas a changed path belongs to. A path can belong to several. */
export function riskAreasOf(path: string): RiskArea[] {
  const areas: RiskArea[] = [];
  if (/^migrations\//.test(path) || /^ops\/.*\.sql$/.test(path)) areas.push("migrations");
  if (
    /(^|\/)(auth|security|session|sessions|crypto|secrets?)([./-]|$)/i.test(path) ||
    /^src\/lib\/(auth|security)\//.test(path) ||
    path === "SECURITY.md" ||
    path === "vite.config.ts"
  )
    areas.push("auth and security");
  if (/(^|\/)(billing|polar|paddle|stripe|entitle|subscription)/i.test(path)) areas.push("billing");
  if (/^\.github\//.test(path)) areas.push("workflows");
  if (/^packages\//.test(path)) areas.push("public packages");
  if (
    path === "package.json" ||
    path === "package-lock.json" ||
    /(^|\/)package(-lock)?\.json$/.test(path)
  )
    areas.push("dependencies");
  return areas;
}

export type DiffSummary = {
  commits: number;
  files: number;
  added: number;
  modified: number;
  deleted: number;
  renamed: number;
  risks: { area: RiskArea; files: string[] }[];
};

export function summarizeDiff(commits: Commit[], files: ChangedFile[]): DiffSummary {
  const count = (letter: string) => files.filter((f) => f.status.startsWith(letter)).length;
  const risks = RISK_AREAS.map((area) => ({
    area,
    files: files.filter((f) => riskAreasOf(f.path).includes(area)).map((f) => f.path),
  })).filter((r) => r.files.length > 0);
  return {
    commits: commits.length,
    files: files.length,
    added: count("A"),
    modified: count("M"),
    deleted: count("D"),
    renamed: count("R"),
    risks,
  };
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringMap(value: unknown): Record<string, string> {
  if (!isObject(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) if (typeof v === "string") out[k] = v;
  return out;
}

const DEP_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

export type SpecKind = "registry" | "git" | "url" | "file" | "workspace" | "wildcard" | "alias";

/** What kind of place a dependency spec points at. */
export function specKind(spec: string): SpecKind {
  const s = spec.trim();
  if (/^(git\+|git:|github:|gitlab:|bitbucket:|gist:)/i.test(s)) return "git";
  if (/^[\w.-]+\/[\w.-]+(#.*)?$/.test(s)) return "git";
  if (/^(https?:|ssh:|git@)/i.test(s)) return "url";
  if (/^file:/i.test(s)) return "file";
  if (/^(workspace|link|portal):/i.test(s)) return "workspace";
  if (/^npm:/i.test(s)) return "alias";
  if (s === "" || s === "*" || /^x$/i.test(s) || /^latest$/i.test(s) || /^>=?\s*0(\.0)*$/.test(s))
    return "wildcard";
  return "registry";
}

export type LocalPackage = {
  /** Folder, such as packages/agent-check. */
  dir: string;
  manifest: unknown;
  /** Whether the folder holds a LICENSE file. */
  hasLicense: boolean;
  /** Names in the folder, to see whether files listed in "files" exist. */
  entries: string[];
};

export type AuditInput = {
  base: { ref: string; sha: string };
  head: { ref: string; sha: string };
  commits: Commit[];
  files: ChangedFile[];
  packageJson: unknown;
  lockfile: unknown;
  changelog: string;
  packages: LocalPackage[];
  /** Node versions the workflows ask setup-node for. */
  workflowNodeVersions: string[];
  rootHasLicense: boolean;
};

export type ReleaseCandidateReport = {
  base: { ref: string; sha: string };
  head: { ref: string; sha: string };
  version: string | null;
  diff: DiffSummary;
  dependencies: {
    declared: number;
    locked: number;
    registryLocked: number;
    withIntegrity: number;
    installScripts: string[];
    licenses: Record<string, number>;
    kinds: Record<string, number>;
  };
  unreleased: { groups: ChangeGroup[]; items: number };
  findings: Finding[];
  blocking: number;
  warnings: number;
  passed: boolean;
  draftNotes: string;
};

function lockPackages(lock: Json): Record<string, Json> {
  const out: Record<string, Json> = {};
  if (isObject(lock.packages)) {
    for (const [k, v] of Object.entries(lock.packages)) if (isObject(v)) out[k] = v;
  }
  return out;
}

/** The lockfile entry a dependency of `from` resolves to, following npm's nested lookup. */
function resolveEntry(packages: Record<string, Json>, from: string, name: string): string | null {
  let dir = from;
  for (;;) {
    const candidate = dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`;
    if (packages[candidate]) return candidate;
    if (!dir) return null;
    const up = dir.lastIndexOf("/node_modules/");
    dir = up >= 0 ? dir.slice(0, up) : "";
  }
}

function auditDependencies(
  input: AuditInput,
  findings: Finding[],
): ReleaseCandidateReport["dependencies"] {
  const stats: ReleaseCandidateReport["dependencies"] = {
    declared: 0,
    locked: 0,
    registryLocked: 0,
    withIntegrity: 0,
    installScripts: [],
    licenses: {},
    kinds: {},
  };
  const pkg = input.packageJson;
  const lock = input.lockfile;
  if (!isObject(pkg)) {
    findings.push({
      level: "block",
      area: "dependencies",
      code: "package_unreadable",
      message: "package.json is not a JSON object.",
    });
    return stats;
  }
  if (!isObject(lock) || !isObject(lock.packages)) {
    findings.push({
      level: "block",
      area: "dependencies",
      code: "lockfile_unreadable",
      message:
        "package-lock.json is missing or has no packages map (lockfile version 2 or 3 is needed).",
    });
    return stats;
  }
  const packages = lockPackages(lock);
  const root = packages[""] ?? {};
  if (typeof lock.lockfileVersion !== "number" || lock.lockfileVersion < 2) {
    findings.push({
      level: "block",
      area: "dependencies",
      code: "lockfile_version",
      message: `package-lock.json is lockfile version ${String(lock.lockfileVersion)}; version 2 or 3 is needed for integrity hashes.`,
    });
  }

  if (pkg.name !== root.name || pkg.version !== root.version) {
    findings.push({
      level: "block",
      area: "dependencies",
      code: "root_mismatch",
      message: `package.json is ${String(pkg.name)}@${String(pkg.version)}, but the lockfile root is ${String(root.name)}@${String(root.version)}.`,
    });
  }

  // Declared specs must be the same in the lockfile root, both ways.
  for (const field of DEP_FIELDS) {
    const declared = stringMap(pkg[field]);
    const locked = stringMap(root[field]);
    for (const [name, spec] of Object.entries(declared)) {
      stats.declared += 1;
      if (!(name in locked)) {
        findings.push({
          level: "block",
          area: "dependencies",
          code: "missing_from_lock",
          message: `${name} (${field}) is in package.json but not in the lockfile root. Run npm install and commit the lockfile.`,
        });
      } else if (locked[name] !== spec) {
        findings.push({
          level: "block",
          area: "dependencies",
          code: "spec_mismatch",
          message: `${name} (${field}) is "${spec}" in package.json but "${locked[name]}" in the lockfile.`,
        });
      }
      const kind = specKind(spec);
      stats.kinds[kind] = (stats.kinds[kind] ?? 0) + 1;
      if (kind === "git" || kind === "url" || kind === "wildcard") {
        findings.push({
          level: "block",
          area: "dependencies",
          code: `unpinned_${kind}`,
          message: `${name} is "${spec}", a ${kind} spec that does not name a registry version.`,
        });
      } else if (kind === "file" || kind === "workspace") {
        const target = spec.replace(/^(file|workspace|link|portal):/i, "").replace(/^\.\//, "");
        const inside =
          target !== "" &&
          !target.startsWith("/") &&
          !target.split("/").includes("..") &&
          !/^[A-Za-z]:/.test(target);
        const entry = packages[`node_modules/${name}`];
        if (!inside) {
          findings.push({
            level: "block",
            area: "dependencies",
            code: "file_outside_repo",
            message: `${name} is "${spec}", which points outside this repository.`,
          });
        } else if (!packages[target]) {
          findings.push({
            level: "block",
            area: "dependencies",
            code: "file_target_missing",
            message: `${name} is "${spec}", but the lockfile has no entry for ${target}.`,
          });
        } else {
          findings.push({
            level: "info",
            area: "dependencies",
            code: "local_file_dependency",
            message: `${name} is "${spec}", a folder in this repository${entry?.link === true ? ", linked by the lockfile" : ""}. It is installed from the checkout, not the registry.`,
          });
        }
      }
    }
    for (const name of Object.keys(locked)) {
      if (!(name in declared)) {
        findings.push({
          level: "block",
          area: "dependencies",
          code: "extra_in_lock",
          message: `${name} (${field}) is in the lockfile root but not in package.json.`,
        });
      }
    }
  }

  // npm does not copy overrides into the lockfile, so check that every locked copy has the version an exact override asks for.
  for (const [name, spec] of Object.entries(stringMap(pkg.overrides))) {
    if (!/^\d+\.\d+\.\d+/.test(spec)) {
      findings.push({
        level: "info",
        area: "dependencies",
        code: "override_range",
        message: `overrides.${name} is "${spec}", a range; the locked versions are not compared with it.`,
      });
      continue;
    }
    const copies = Object.entries(packages).filter(
      ([key]) => key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`),
    );
    const wrong = copies.filter(([, entry]) => entry.version !== spec);
    if (copies.length === 0) {
      findings.push({
        level: "info",
        area: "dependencies",
        code: "override_unused",
        message: `overrides.${name} asks for ${spec}, and the lockfile has no copy of ${name}.`,
      });
    } else if (wrong.length) {
      findings.push({
        level: "warn",
        area: "dependencies",
        code: "override_not_applied",
        message: `overrides.${name} asks for ${spec}, but the lockfile has ${wrong.map(([key, entry]) => `${key}@${String(entry.version)}`).join(", ")}.`,
      });
    } else {
      findings.push({
        level: "info",
        area: "dependencies",
        code: "override_applied",
        message: `overrides.${name} asks for ${spec}, and every locked copy (${copies.length}) is ${spec}.`,
      });
    }
  }

  // Every locked package.
  for (const [key, entry] of Object.entries(packages)) {
    if (key === "") continue;
    stats.locked += 1;
    if (entry.link === true) continue;
    const resolved = typeof entry.resolved === "string" ? entry.resolved : null;
    const local =
      !key.includes("node_modules/") || (resolved !== null && !/^[a-z]+:/i.test(resolved));
    if (local) {
      // A folder of this repository, such as packages/agent-check/ts6.
      for (const field of ["dependencies", "devDependencies"] as const) {
        for (const [name, spec] of Object.entries(stringMap(entry[field]))) {
          const kind = specKind(spec);
          if (kind === "git" || kind === "url" || kind === "wildcard") {
            findings.push({
              level: "block",
              area: "dependencies",
              code: `unpinned_${kind}`,
              message: `${key} depends on ${name} as "${spec}", a ${kind} spec.`,
            });
          }
          const target = resolveEntry(packages, key, name);
          if (!target) {
            findings.push({
              level: "block",
              area: "dependencies",
              code: "unresolved",
              message: `${key} depends on ${name}, which the lockfile does not resolve.`,
            });
          }
        }
      }
      if (typeof entry.license !== "string") {
        findings.push({
          level: "info",
          area: "dependencies",
          code: "local_license_field",
          message: `${key} is a folder of this repository and names no license in its package.json; the repository LICENSE covers it.`,
        });
      }
      continue;
    }
    if (resolved !== null && /^(git|github|http:|ssh)/i.test(resolved)) {
      findings.push({
        level: "block",
        area: "dependencies",
        code: "non_registry_source",
        message: `${key} is locked to a source that is not the registry.`,
      });
    }
    if (entry.inBundle === true) {
      if (typeof entry.integrity !== "string") {
        findings.push({
          level: "info",
          area: "dependencies",
          code: "bundled_without_integrity",
          message: `${key} ships inside its parent package's tarball, so it has no integrity hash of its own; the parent's hash covers it.`,
        });
      }
    } else {
      stats.registryLocked += 1;
      if (typeof entry.integrity === "string" && /^(sha512|sha384|sha256)-/.test(entry.integrity)) {
        stats.withIntegrity += 1;
      } else {
        findings.push({
          level: "block",
          area: "dependencies",
          code: "missing_integrity",
          message: `${key} has no integrity hash in the lockfile.`,
        });
      }
      if (resolved === null && entry.optional !== true) {
        findings.push({
          level: "warn",
          area: "dependencies",
          code: "missing_resolved",
          message: `${key} has no resolved address in the lockfile.`,
        });
      }
    }
    if (entry.hasInstallScript === true) stats.installScripts.push(key);
    const license = typeof entry.license === "string" ? entry.license : "(none)";
    stats.licenses[license] = (stats.licenses[license] ?? 0) + 1;
    if (license === "(none)" && entry.inBundle !== true) {
      findings.push({
        level: "warn",
        area: "dependencies",
        code: "license_missing",
        message: `${key} names no license in the lockfile.`,
      });
    }
  }
  for (const key of stats.installScripts) {
    findings.push({
      level: "info",
      area: "dependencies",
      code: "install_script",
      message: `${key} runs an install script${packages[key]?.optional === true ? " (optional)" : ""}.`,
    });
  }

  // Sub-packages: the lockfile's copy of each local package.json agrees with the file.
  for (const local of input.packages) {
    const entry = packages[local.dir];
    if (!entry || !isObject(local.manifest)) continue;
    if (entry.name !== local.manifest.name || entry.version !== local.manifest.version) {
      findings.push({
        level: "block",
        area: "dependencies",
        code: "subpackage_mismatch",
        message: `${local.dir}/package.json is ${String(local.manifest.name)}@${String(local.manifest.version)}, but the lockfile has ${String(entry.name)}@${String(entry.version)}.`,
      });
    }
    for (const field of ["dependencies", "devDependencies"] as const) {
      const declared = stringMap(local.manifest[field]);
      const locked = stringMap(entry[field]);
      for (const [name, spec] of Object.entries(declared)) {
        if (locked[name] !== spec) {
          findings.push({
            level: "block",
            area: "dependencies",
            code: "subpackage_mismatch",
            message: `${local.dir}: ${name} is "${spec}" in package.json but ${locked[name] === undefined ? "missing" : `"${locked[name]}"`} in the lockfile.`,
          });
        }
      }
    }
  }
  return stats;
}

function auditReproducibility(input: AuditInput, findings: Finding[]) {
  const pkg = isObject(input.packageJson) ? input.packageJson : {};
  const engines = stringMap(pkg.engines);
  const ci = [...new Set(input.workflowNodeVersions)].sort();
  if (!engines.node) {
    findings.push({
      level: "warn",
      area: "reproducibility",
      code: "no_engines",
      message: `The root package.json has no engines.node${ci.length ? `; the workflows use Node ${ci.join(", ")}` : ""}. A different Node version is not refused at install.`,
    });
  } else if (ci.length && !ci.some((v) => engines.node!.includes(v))) {
    findings.push({
      level: "info",
      area: "reproducibility",
      code: "engines_ci",
      message: `engines.node is "${engines.node}"; the workflows use Node ${ci.join(", ")}.`,
    });
  }
  if (typeof pkg.packageManager !== "string") {
    findings.push({
      level: "info",
      area: "reproducibility",
      code: "no_package_manager",
      message:
        "package.json has no packageManager field, so the npm version used to install is not recorded.",
    });
  }
  if (!input.rootHasLicense) {
    findings.push({
      level: "block",
      area: "reproducibility",
      code: "root_license_missing",
      message: "The repository has no LICENSE file.",
    });
  }

  for (const local of input.packages) {
    if (!isObject(local.manifest)) {
      findings.push({
        level: "info",
        area: "reproducibility",
        code: "no_manifest",
        message: `${local.dir} has no package.json, so it is not an npm package.`,
      });
      continue;
    }
    const m = local.manifest;
    if (m.private === true) {
      findings.push({
        level: "info",
        area: "reproducibility",
        code: "private_package",
        message: `${local.dir} (${String(m.name)}) is private and is not published.`,
      });
      continue;
    }
    const missing: string[] = [];
    if (typeof m.name !== "string") missing.push("name");
    if (typeof m.version !== "string" || !/^\d+\.\d+\.\d+/.test(m.version)) missing.push("version");
    if (typeof m.license !== "string") missing.push("license");
    if (!Array.isArray(m.files) && !isObject(m.exports) && typeof m.exports !== "string")
      missing.push("files or exports");
    if (!local.hasLicense && !(Array.isArray(m.files) && m.files.includes("LICENSE")))
      missing.push("LICENSE file");
    else if (!local.hasLicense) missing.push("LICENSE file");
    if (missing.length) {
      findings.push({
        level: "block",
        area: "reproducibility",
        code: "publishable_incomplete",
        message: `${local.dir} can be published but lacks: ${missing.join(", ")}.`,
      });
    } else {
      findings.push({
        level: "info",
        area: "reproducibility",
        code: "publishable_ok",
        message: `${local.dir} (${String(m.name)}@${String(m.version)}) has name, version, license, files, and a LICENSE file.`,
      });
    }
    if (Array.isArray(m.files)) {
      for (const f of m.files) {
        if (typeof f !== "string" || f === "LICENSE" || f === "README.md") continue;
        // dist is built, so it may be absent in a checkout.
        if (f === "dist") continue;
        if (!local.entries.includes(f)) {
          findings.push({
            level: "warn",
            area: "reproducibility",
            code: "files_entry_missing",
            message: `${local.dir} lists "${f}" in files, but the folder does not have it.`,
          });
        }
      }
    }
    if (!isObject(m.engines) || typeof m.engines.node !== "string") {
      findings.push({
        level: "warn",
        area: "reproducibility",
        code: "package_no_engines",
        message: `${local.dir} names no engines.node.`,
      });
    }
  }
}

function unreleasedGroups(changelog: string): { groups: ChangeGroup[]; found: boolean } {
  const log = parseChangelog(changelog);
  const section = log.sections.find((s) => s.title.trim().toLowerCase() === "unreleased");
  if (!section) return { groups: [], found: false };
  const order = (title: string) => (GROUPS.includes(title) ? GROUPS.indexOf(title) : GROUPS.length);
  return {
    groups: [...section.groups].sort((a, b) => order(a.title) - order(b.title)),
    found: true,
  };
}

function short(sha: string) {
  return sha.slice(0, 8);
}

export function draftReleaseNotes(input: {
  base: { ref: string; sha: string };
  head: { ref: string; sha: string };
  diff: DiffSummary;
  groups: ChangeGroup[];
}): string {
  const lines: string[] = [];
  lines.push("DRAFT — not published. The version is still TBD by the owner.");
  lines.push("");
  lines.push("# Draft release notes: version TBD");
  lines.push("");
  lines.push(
    `Changes since ${input.base.ref} (${short(input.base.sha)}) up to ${input.head.ref} (${short(input.head.sha)}): ${input.diff.commits} commits, ${input.diff.files} files (${input.diff.added} added, ${input.diff.modified} changed, ${input.diff.deleted} deleted${input.diff.renamed ? `, ${input.diff.renamed} renamed` : ""}).`,
  );
  lines.push("");
  if (input.diff.risks.length) {
    lines.push("Areas to look at before release:");
    lines.push("");
    for (const r of input.diff.risks)
      lines.push(`- ${r.area}: ${r.files.length} file${r.files.length === 1 ? "" : "s"}`);
    lines.push("");
  }
  for (const group of input.groups) {
    if (!group.items.length) continue;
    lines.push(`## ${group.title}`);
    lines.push("");
    for (const item of group.items) lines.push(`- ${item}`);
    lines.push("");
  }
  lines.push(
    "DRAFT — not published. Nothing here chooses a version, makes a tag, or publishes a release.",
  );
  return lines.join("\n").trimEnd() + "\n";
}

export function auditReleaseCandidate(input: AuditInput): ReleaseCandidateReport {
  const findings: Finding[] = [];
  const diff = summarizeDiff(input.commits, input.files);
  if (input.commits.length === 0) {
    findings.push({
      level: "warn",
      area: "compare",
      code: "no_commits",
      message: `There are no commits between ${input.base.ref} and ${input.head.ref}.`,
    });
  }
  for (const r of diff.risks) {
    findings.push({
      level: "info",
      area: "compare",
      code: `risk_${r.area.replace(/\W+/g, "_")}`,
      message: `${r.area}: ${r.files.length} changed file${r.files.length === 1 ? "" : "s"} (${r.files.slice(0, 6).join(", ")}${r.files.length > 6 ? ", …" : ""}).`,
    });
  }

  const dependencies = auditDependencies(input, findings);
  auditReproducibility(input, findings);

  const unreleased = unreleasedGroups(input.changelog);
  const items = unreleased.groups.reduce((n, g) => n + g.items.length, 0);
  if (!unreleased.found) {
    findings.push({
      level: "block",
      area: "notes",
      code: "no_unreleased",
      message: "CHANGELOG.md has no ## Unreleased heading.",
    });
  } else if (items === 0) {
    findings.push({
      level: "warn",
      area: "notes",
      code: "empty_unreleased",
      message: "CHANGELOG.md has no items under ## Unreleased.",
    });
  }

  const draftNotes = draftReleaseNotes({
    base: input.base,
    head: input.head,
    diff,
    groups: unreleased.groups,
  });
  const lost = unreleased.groups
    .flatMap((g) => g.items)
    .filter((item) => !draftNotes.includes(`- ${item}`));
  if (lost.length) {
    findings.push({
      level: "block",
      area: "notes",
      code: "notes_incomplete",
      message: `The draft release notes leave out ${lost.length} Unreleased item${lost.length === 1 ? "" : "s"}.`,
    });
  }
  if (!draftNotes.startsWith("DRAFT")) {
    findings.push({
      level: "block",
      area: "notes",
      code: "notes_unmarked",
      message: "The draft release notes are not marked DRAFT.",
    });
  }

  const blocking = findings.filter((f) => f.level === "block").length;
  const warnings = findings.filter((f) => f.level === "warn").length;
  const pkg = isObject(input.packageJson) ? input.packageJson : {};
  return {
    base: input.base,
    head: input.head,
    version: typeof pkg.version === "string" ? pkg.version : null,
    diff,
    dependencies,
    unreleased: { groups: unreleased.groups, items },
    findings,
    blocking,
    warnings,
    passed: blocking === 0,
    draftNotes,
  };
}

const MARK: Record<Level, string> = { block: "✗", warn: "!", info: "·" };

export function formatReport(report: ReleaseCandidateReport): string {
  const out: string[] = [];
  out.push(
    `Release candidate review: ${report.base.ref} (${short(report.base.sha)}) → ${report.head.ref} (${short(report.head.sha)})`,
  );
  out.push(
    `Version in package.json: ${report.version ?? "none"} (the next version is TBD by the owner)`,
  );
  out.push("");
  const d = report.diff;
  out.push(
    `Changes: ${d.commits} commits, ${d.files} files (${d.added} added, ${d.modified} changed, ${d.deleted} deleted, ${d.renamed} renamed)`,
  );
  for (const r of d.risks) out.push(`  ${r.area}: ${r.files.join(", ")}`);
  out.push("");
  const dep = report.dependencies;
  out.push(
    `Dependencies: ${dep.declared} declared, ${dep.locked} lockfile entries, ${dep.withIntegrity}/${dep.registryLocked} registry packages with integrity, ${dep.installScripts.length} with install scripts`,
  );
  out.push(`Unreleased changelog items: ${report.unreleased.items}`);
  out.push("");
  for (const f of report.findings)
    out.push(`${MARK[f.level]} [${f.level}] ${f.area}: ${f.message}`);
  out.push("");
  out.push(
    report.passed
      ? `Passed: no blocking findings, ${report.warnings} warning${report.warnings === 1 ? "" : "s"}.`
      : `Blocked: ${report.blocking} blocking finding${report.blocking === 1 ? "" : "s"}, ${report.warnings} warning${report.warnings === 1 ? "" : "s"}.`,
  );
  return out.join("\n") + "\n";
}
