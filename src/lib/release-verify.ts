/**
 * Whether what is published matches what was meant to ship: Aperture's own
 * releases, and the two actions built from it (Aperture Agent Check and
 * Aperture Bot), whose bundles carry the checks.
 *
 * A release can be half done without anything failing: a tag made before its
 * build finished lands on the old commit, a release published by hand skips
 * the build, `v1` stays behind. Each of those ships old code to everyone on
 * `@v1`. These rules say so, in words a person can act on.
 *
 * Pure: the script (`scripts/release-verify.ts`) gathers the facts from git
 * and GitHub; tests import this directly.
 */

import {
  WITHDRAWN_RELEASES,
  unexpectedWithdrawals,
  withdrawnVersion,
  withdrawnTarget,
} from "./release-withdrawal.ts";

export type Level = "ok" | "warn" | "fail";
export type Finding = { level: Level; text: string };

/** Aperture itself: what the files say, and what GitHub has published. */
export type AppFacts = {
  /** package.json's version. */
  version: string;
  /** Every version with a heading in CHANGELOG.md, newest first. */
  changelog: string[];
  /** Published (not draft) releases, as tags. */
  published: string[];
  /** For each published tag, the version package.json says at that commit (null when it could not be read). */
  versionAtTag: Record<string, string | null>;
  /** Visible draft releases and independently checked raw withdrawn tag refs. */
  drafts?: string[];
  withdrawnRefs?: string[];
  /** Resolved exact commit for each recent published app release checked by the script. */
  releaseTargets?: Record<string, string | null>;
};

/** One action repository: its newest release, `v1`, and what the newest release was built from. */
export type ActionFacts = {
  name: string;
  repo: string;
  /** The newest published release: its tag and the commit the tag is on. */
  latest: { tag: string; commit: string } | null;
  /** Where the major tag points. */
  major: { tag: string; commit: string } | null;
  /** The message of the commit the newest release is on. */
  message: string | null;
  /**
   * The newest release's notes. "Build from Aperture" writes the commit it built there, which is
   * the truth even when the build changed nothing and the tag went on the previous build commit.
   */
  notes?: string | null;
  /** Bundled Aperture files that changed between the commit it was built from and Aperture's live release. Null: not compared. */
  staleFiles: string[] | null;
  /** The Aperture release it was compared with. */
  against: string | null;
  /** How long ago that release was published, in hours. Null: not known. */
  againstAgeHours?: number | null;
};

/**
 * How long after an Aperture release its actions may still be on the previous build. The check
 * runs the moment a release is published, before anyone can have rebuilt from it; within this
 * window a stale action is a warning, and the daily run fails once it has passed.
 */
export const REBUILD_GRACE_HOURS = 6;

const BUILT_FROM = /^Build dist from Hankaws\/aperture@([0-9a-f]{7,40})\b/;

const NOTES_FROM =
  /Built from \[Hankaws\/aperture@[0-9a-f]{7,40}\]\(https:\/\/github\.com\/Hankaws\/aperture\/commit\/([0-9a-f]{40})\)/;

/** The Aperture commit a release's notes say it was built from. */
export function builtFromNotes(notes: string | null | undefined): string | null {
  return notes ? (NOTES_FROM.exec(notes)?.[1] ?? null) : null;
}

/**
 * What the newest release was built from: its notes first, then its commit. A build that changes
 * no file makes no commit, so its tag lands on the previous build commit, whose message names the
 * older Aperture commit; the notes name the one it was built from, which gave the same files.
 */
export function releaseBuiltFrom(facts: Pick<ActionFacts, "message" | "notes">): string | null {
  return builtFromNotes(facts.notes) ?? builtFrom(facts.message);
}

/** The Aperture commit a build commit says it was built from. */
export function builtFrom(message: string | null): string | null {
  return message ? (BUILT_FROM.exec(message.trim())?.[1] ?? null) : null;
}

function semver(v: string): number[] {
  return v
    .replace(/^v/, "")
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
}

/** Newer first. */
export function compareVersions(a: string, b: string): number {
  const x = semver(a);
  const y = semver(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (y[i] ?? 0) - (x[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const short = (sha: string) => sha.slice(0, 7);

/**
 * The versions merged and newer than every published release, oldest first: the order they must
 * go out in, or the older counts as never published once a newer one is out.
 */
export function waitingVersions(
  versions: readonly string[],
  published: readonly string[],
): string[] {
  const out = new Set(published.map((t) => t.replace(/^v/, "")));
  const newest = [...out].sort(compareVersions)[0];
  return [...new Set(versions)]
    .filter(
      (v) =>
        !withdrawnVersion(v) &&
        !out.has(v) &&
        (newest === undefined || compareVersions(v, newest) < 0),
    )
    .sort(compareVersions)
    .reverse();
}

/**
 * The versions merged but skipped since the release before last: older than the newest published
 * release and newer than the one before it, oldest first. These are the slip release:verify fails
 * on (0.28.0 out before 0.27.0); gaps further back are history, left to the owner.
 */
export function skippedVersions(
  versions: readonly string[],
  published: readonly string[],
): string[] {
  const out = new Set(published.map((t) => t.replace(/^v/, "")));
  const [newest, previous] = [...out].sort(compareVersions);
  if (newest === undefined) return [];
  return [...new Set(versions)]
    .filter(
      (v) =>
        !withdrawnVersion(v) &&
        !out.has(v) &&
        compareVersions(v, newest) > 0 &&
        (previous === undefined || compareVersions(v, previous) < 0),
    )
    .sort(compareVersions)
    .reverse();
}

/** The newest published release when it is newer than `version` ("0.54.1"), else null. */
export function newerPublished(version: string, published: readonly string[]): string | null {
  const newest = published.map((t) => t.replace(/^v/, "")).sort(compareVersions)[0];
  return newest !== undefined && compareVersions(newest, version) < 0 ? newest : null;
}

export function judgeApp(facts: AppFacts): Finding[] {
  const out: Finding[] = [];
  const unexpected = unexpectedWithdrawals(
    [...facts.published, ...(facts.drafts ?? [])],
    facts.withdrawnRefs ?? [],
  );
  for (const tag of unexpected)
    out.push({
      level: "fail",
      text: `Unexpected withdrawn Aperture tag or release ${tag}. Stop publication and investigate; do not retag or backfill it.`,
    });
  const eligiblePublished = facts.published.filter((tag) => {
    const target = facts.releaseTargets?.[tag];
    if (target && withdrawnTarget(target)) {
      out.push({
        level: "fail",
        text: `Aperture ${tag} points to the withdrawn v0.59.0 source commit. Stop publication and investigate.`,
      });
      return false;
    }
    return !withdrawnVersion(tag);
  });
  const withdrawals = WITHDRAWN_RELEASES.filter((r) =>
    [...facts.changelog, facts.version].includes(r.version),
  );
  for (const entry of withdrawals) {
    if (facts.withdrawnRefs === undefined || facts.drafts === undefined)
      out.push({
        level: "fail",
        text: `Aperture v${entry.version} withdrawal metadata was not checked.`,
      });
    else if (!unexpected.some((tag) => tag.replace(/^v/, "") === entry.version))
      out.push({
        level: "warn",
        text: `Aperture v${entry.version} was intentionally withdrawn before publication. Do not backfill it. ${entry.reason} Planned successor: v${entry.plannedSuccessor} (check its own release status separately).`,
      });
  }
  const published = new Set(eligiblePublished.map((t) => t.replace(/^v/, "")));
  const newest = [...published].sort(compareVersions)[0];

  // A version that never went out. Skipped since the release before last is the slip this exists
  // for (0.28.0 out before 0.27.0); older gaps are history, said once, for the owner to fill or leave.
  const skipped = facts.changelog.filter(
    (v) =>
      !withdrawnVersion(v) &&
      !published.has(v) &&
      newest !== undefined &&
      compareVersions(v, newest) > 0,
  );
  const recent = skippedVersions(facts.changelog, eligiblePublished);
  const older = skipped.filter((v) => !recent.includes(v));
  for (const v of recent)
    out.push({
      level: "fail",
      text: `Aperture ${v} was never published, though ${newest} was. Publish it, without making it the latest: npm run -s release:publish -- --all`,
    });
  if (older.length > 0)
    out.push({
      level: "warn",
      text: `Older Aperture versions in CHANGELOG.md were never published: ${[...older].sort(compareVersions).join(", ")}. Publish them, none becoming the latest, with npm run -s release:publish -- <version>, or leave them.`,
    });

  // Merged, and newer than every published release: waiting to go out. Two or more must go out
  // oldest first, or the older becomes "never published" the moment the newer is out.
  const waiting = waitingVersions([...facts.changelog, facts.version], eligiblePublished);
  if (waiting.length === 1)
    out.push({
      level: "warn",
      text: `Aperture ${waiting[0]} is merged but not published yet: npm run -s release:publish -- ${waiting[0]}`,
    });
  else if (waiting.length > 1)
    out.push({
      level: "warn",
      text: `Aperture ${waiting.slice(0, -1).join(", ")} and ${waiting.at(-1)} are merged but not published yet. Publish them oldest first, or ${waiting[0]} counts as never published once a newer one is out: npm run -s release:publish -- --all`,
    });

  for (const tag of facts.published) {
    const want = tag.replace(/^v/, "");
    const at = facts.versionAtTag[tag];
    if (at === null || facts.releaseTargets?.[tag] === null)
      out.push({
        level: "fail",
        text: `Aperture ${tag} has unresolved tag or package version metadata. Investigate before publishing.`,
      });
    else if (at !== undefined && at !== want)
      out.push({
        level: "fail",
        text: `Aperture ${tag} is tagged on a commit whose package.json says ${at}: the tag is on the wrong commit.`,
      });
  }

  if (out.every((f) => f.level !== "fail"))
    out.unshift({
      level: "ok",
      text: `Aperture: ${newest ? `v${newest} is the newest release` : "no release yet"}${older.length === 0 && withdrawals.length === 0 ? ", and every version before it was published" : ""}.`,
    });
  return out;
}

/** How long after a release is published a live site still on the version before only warns. */
export const DEPLOY_GRACE_HOURS = 1;

/** A live site whose database is younger than this lost its old one: it is months old. */
export const NEW_DATABASE_DAYS = 3;

/** How old the last copy of the database may get: one night can fail, and GitHub starts it late. */
export const COPY_DAYS = 3;

/** From this share of its limit on, a database that fills up is said while there is time to act. */
export const ROOM_SHARE = 0.8;

/** The live site, as its /api/health (src/lib/health.ts) answers, against the newest release. */
export type SiteFacts = {
  url: string;
  /** What /api/health answered; null when it could not be reached at all. */
  health: {
    status: number;
    body: {
      ok?: boolean;
      version?: string;
      problems?: string[];
      /** Null or absent where it is not known; older versions do not say `since`. */
      database?: { ms?: number; since?: string | null };
      /** The day of the last copy of the database, only where copies are made. */
      copies?: { last: string | null };
      /** How full the database is; `allowedMb` is null where its host names no limit. */
      room?: { usedMb: number; allowedMb: number | null };
    } | null;
  } | null;
  /** The newest published release and how long ago it came out. */
  released: { version: string; ageHours: number | null } | null;
  now: number;
};

export function judgeSite(facts: SiteFacts): Finding[] {
  const where = `The live site (${facts.url})`;
  if (!facts.health)
    return [
      { level: "warn", text: `${where} could not be reached, so its version was not checked.` },
    ];
  const { status, body } = facts.health;
  if (!body || typeof body.version !== "string")
    return [
      { level: "fail", text: `${where} answered ${status} at /api/health with no health report.` },
    ];
  const out: Finding[] = [];
  if (body.ok !== true)
    out.push({
      level: "fail",
      text: `${where} is not healthy: ${(body.problems ?? []).join(" ") || `/api/health answered ${status}.`}`,
    });
  const since = body.database?.since ? Date.parse(body.database.since) : NaN;
  if (facts.now - since < NEW_DATABASE_DAYS * 24 * 3_600_000)
    out.push({
      level: "fail",
      text: `${where} has a new database, first used on ${new Date(since).toISOString().slice(0, 16).replace("T", " ")} UTC. Accounts and projects from before are not in it.`,
    });
  const released = facts.released;
  if (released && compareVersions(body.version, released.version) > 0) {
    const age = released.ageHours;
    const fresh = age !== null && age >= 0 && age < DEPLOY_GRACE_HOURS;
    out.push({
      level: fresh ? "warn" : "fail",
      text: `${where} runs ${body.version}, older than ${released.version}, the newest release.${fresh ? ` That came out under ${DEPLOY_GRACE_HOURS === 1 ? "an hour" : `${DEPLOY_GRACE_HOURS} hours`} ago, so its deploy may still be running.` : " Its deploy did not land: check the deployment."}`,
    });
  }
  const { usedMb = 0, allowedMb } = body.room ?? {};
  // In steps of ten, so that Site watch does not write to its issue at every megabyte.
  if (body.ok === true && allowedMb && usedMb >= allowedMb * ROOM_SHARE)
    out.push({
      level: "fail",
      text: `${where} is up, but its database is more than ${Math.floor((usedMb / allowedMb) * 10)}0% full: its host allows ${allowedMb} MB. Once it is full, nobody can sign in or save.`,
    });
  const copies = body.copies;
  if (copies && !(facts.now - Date.parse(copies.last ?? "") <= COPY_DAYS * 24 * 3_600_000))
    out.push({
      level: "fail",
      text: `${where} is up, but ${copies.last ? `the last copy of its database is from ${copies.last}` : "no copy of its database was ever made"}. Look at the workflow "Backup" in the private repository that keeps the copies.`,
    });
  if (out.length === 0)
    out.push({
      level: "ok",
      text: `${where} runs ${body.version}, with every migration run${released && body.version !== released.version ? ` (${released.version} is the newest release)` : ""}.${typeof body.database?.ms === "number" ? ` Its database answered in ${body.database.ms} ms.` : ""}`,
    });
  return out;
}

export function judgeAction(facts: ActionFacts): Finding[] {
  const { name, latest, major } = facts;
  if (!latest) return [{ level: "warn", text: `${name}: no published release to check.` }];
  const out: Finding[] = [];
  // The tag must be on a build commit; what it was built from, the notes say best.
  const from = builtFrom(facts.message) ? releaseBuiltFrom(facts) : null;

  if (!from) {
    out.push({
      level: "fail",
      text: `${name} ${latest.tag} is on ${short(latest.commit)}, which is not a build commit ("${(facts.message ?? "").split("\n")[0]!.slice(0, 80)}"). Its tag was made before the build finished, or by hand: move ${latest.tag} to the commit "Build from Aperture" made.`,
    });
  }
  if (!major) {
    out.push({
      level: "fail",
      text: `${name}: there is no v1 tag, so \`@v1\` workflows cannot run it.`,
    });
  } else if (major.commit !== latest.commit) {
    out.push({
      level: "fail",
      text: `${name}: ${major.tag} is on ${short(major.commit)}, not on ${latest.tag} (${short(latest.commit)}), so \`@${major.tag}\` workflows run an older build. Move it: git tag -f ${major.tag} ${latest.tag} && git push -f origin ${major.tag}`,
    });
  }
  if (from && facts.staleFiles && facts.staleFiles.length > 0) {
    const listed = facts.staleFiles.slice(0, 5).join(", ");
    const more = facts.staleFiles.length > 5 ? ` and ${facts.staleFiles.length - 5} more` : "";
    const age = facts.againstAgeHours;
    const fresh = age != null && age >= 0 && age < REBUILD_GRACE_HOURS;
    out.push({
      level: fresh ? "warn" : "fail",
      text: `${name} ${latest.tag} was built from aperture@${short(from)}, and ${facts.staleFiles.length} ${facts.staleFiles.length === 1 ? "file it bundles has" : "files it bundles have"} changed by ${facts.against ?? "the live release"}: ${listed}${more}. Run "Build from Aperture" with that release and publish the next version.${fresh ? ` ${facts.against} came out ${age < 1 ? "under an hour" : `${Math.floor(age)} ${Math.floor(age) === 1 ? "hour" : "hours"}`} ago, so this only warns until ${REBUILD_GRACE_HOURS} hours after it.` : ""}`,
    });
  }

  if (out.length === 0)
    out.push({
      level: "ok",
      text: `${name}: ${latest.tag} is a build of aperture@${short(from!)}${facts.staleFiles ? `, current with ${facts.against}` : ""}, and ${major!.tag} is on it.`,
    });
  return out;
}

const MARK: Record<Level, string> = { ok: "✓", warn: "!", fail: "✗" };

export function report(findings: Finding[]): { text: string; failed: boolean } {
  return {
    text: findings.map((f) => `${MARK[f.level]} ${f.text}`).join("\n"),
    failed: findings.some((f) => f.level === "fail"),
  };
}
