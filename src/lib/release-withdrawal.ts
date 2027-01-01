/**
 * Reviewed exceptions to the normal first-parent release history. Keep the historical
 * version and target: changing either would disguise what had been prepared for release.
 * A new version is required, never a different commit under the withdrawn version.
 */
export const WITHDRAWN_RELEASES = Object.freeze([
  Object.freeze({
    version: "0.59.0",
    target: "1fb154ba449248b0147c0b58791b049f66d49328",
    reason: "The prepared source archive contains the removed noncommercial OpenBot fixture.",
    plannedSuccessor: "0.60.0",
  }),
] as const);

export function withdrawnVersion(version: string): boolean {
  return WITHDRAWN_RELEASES.some((entry) => entry.version === version.replace(/^v/, ""));
}

export function validReleaseVersion(version: string): boolean {
  return /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version);
}

export function assertEligibleRelease(version: string, target?: string): void {
  if (!validReleaseVersion(version)) throw new Error("Expected a release version X.Y.Z.");
  if (target !== undefined) assertEligibleTarget(target);
  const entry = WITHDRAWN_RELEASES.find((r) => r.version === version);
  if (entry)
    throw new Error(
      `Aperture v${entry.version} is withdrawn and must not be published or backfilled (${entry.target}). ${entry.reason} Prepare a separately reviewed v${entry.plannedSuccessor}; do not retarget the old version.`,
    );
}

export function withdrawnTarget(target: string): boolean {
  return WITHDRAWN_RELEASES.some((entry) => entry.target === target);
}

export function assertEligibleTarget(target: string): void {
  if (!/^[0-9a-f]{40}$/.test(target)) throw new Error("Expected an exact release commit SHA.");
  const entry = WITHDRAWN_RELEASES.find((r) => r.target === target);
  if (entry)
    throw new Error(
      `The withdrawn v${entry.version} release target (${target}) must not be published under any version.`,
    );
}

export type ReleaseMetadata = { tag_name: string; draft: boolean; published_at?: string | null };
export type MetadataRead = (path: string) => Promise<unknown | null>;

/** Strict JSON reader for withdrawal checks: a successful null is not a 404. */
export async function readStrictMetadata(
  run: (path: string) => string,
  path: string,
): Promise<unknown | null> {
  let raw: string;
  try {
    raw = run(path);
  } catch (error) {
    const stderr = String((error as { stderr?: unknown } | null)?.stderr ?? "").trim();
    // The CLI emits "gh: Not Found (HTTP 404)". Generic "not found", 422,
    // transport failures and conflicting status codes are not evidence of absence.
    if (/\(HTTP 404\)$/.test(stderr) && (stderr.match(/\bHTTP \d{3}\b/g) ?? []).length === 1)
      return null;
    throw new Error(`Could not verify GitHub metadata for ${path}.`, { cause: error });
  }
  const value: unknown = JSON.parse(raw);
  if (value === null) throw new Error(`GitHub returned null metadata for ${path}.`);
  return value;
}

/** Only an actually successful complete page sequence establishes release visibility.
 * An authenticated caller with push access can also see drafts; read-only callers cannot
 * assert that an invisible draft does not exist.
 */
export async function releaseMetadata(
  read: MetadataRead,
  repo: string,
): Promise<ReleaseMetadata[]> {
  const releases: ReleaseMetadata[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= 100; page++) {
    const value = await read(`repos/${repo}/releases?per_page=100&page=${page}`);
    if (
      !Array.isArray(value) ||
      value.length > 100 ||
      value.some(
        (r) =>
          !r ||
          typeof r.tag_name !== "string" ||
          !validReleaseVersion(r.tag_name.replace(/^v/, "")) ||
          typeof r.draft !== "boolean" ||
          (r.published_at !== undefined &&
            r.published_at !== null &&
            typeof r.published_at !== "string"),
      )
    )
      throw new Error("GitHub did not return valid release metadata.");
    for (const release of value as ReleaseMetadata[]) {
      if (seen.has(release.tag_name))
        throw new Error("GitHub returned duplicate release tag metadata.");
      seen.add(release.tag_name);
      releases.push(release);
    }
    if (value.length < 100) return releases;
  }
  throw new Error("Could not establish complete GitHub release metadata.");
}

export const withdrawnTagNames = WITHDRAWN_RELEASES.flatMap((r) => [`v${r.version}`, r.version]);

/** Raw ref presence is enough: never dereference a withdrawn tag and mistake a
 * broken annotated tag for absence. Only an actual 404 may be returned as null.
 */
export async function withdrawnTagRefs(read: MetadataRead, repo: string): Promise<string[]> {
  const found: string[] = [];
  for (const tag of withdrawnTagNames) {
    const path = `repos/${repo}/git/ref/tags/${tag}`;
    const value = await read(path);
    if (value === null) continue;
    const ref = value as { ref?: unknown; object?: { sha?: unknown; type?: unknown } };
    if (
      !ref ||
      ref.ref !== `refs/tags/${tag}` ||
      typeof ref.object?.sha !== "string" ||
      !/^[0-9a-f]{40}$/.test(ref.object.sha) ||
      typeof ref.object.type !== "string"
    )
      throw new Error(`GitHub returned invalid ref metadata for ${tag}.`);
    found.push(tag);
  }
  return found;
}

export function unexpectedWithdrawals(
  releases: readonly string[],
  refs: readonly string[],
): string[] {
  return [...new Set([...releases, ...refs].filter(withdrawnVersion))];
}

/** Existing eligible tags must resolve to the exact intended merge. Refuse
 * unresolved annotations or non-commit targets rather than treating them as absent.
 */
export async function strictTagCommit(
  read: MetadataRead,
  repo: string,
  tag: string,
): Promise<string | null> {
  const exactRef = `refs/tags/${tag}`;
  const value = await read(`repos/${repo}/git/ref/tags/${tag}`);
  if (value === null) return null;
  const ref = value as { ref?: unknown; object?: { sha?: unknown; type?: unknown } };
  if (ref?.ref !== exactRef) throw new Error(`Invalid GitHub ref metadata for ${tag}.`);
  let obj = ref.object;
  const seen = new Set<string>();
  for (let i = 0; i < 10; i++) {
    if (!obj || typeof obj.sha !== "string" || !/^[0-9a-f]{40}$/.test(obj.sha))
      throw new Error(`Unresolved GitHub tag metadata for ${tag}.`);
    if (obj.type === "commit") return obj.sha;
    if (obj.type !== "tag" || seen.has(obj.sha))
      throw new Error(`Invalid GitHub tag target for ${tag}.`);
    seen.add(obj.sha);
    const annotated = (await read(`repos/${repo}/git/tags/${obj.sha}`)) as {
      sha?: unknown;
      object?: typeof obj;
    } | null;
    if (annotated?.sha !== obj.sha) throw new Error(`Unresolved GitHub annotated tag for ${tag}.`);
    obj = annotated.object;
  }
  throw new Error(`Too many GitHub annotated tag levels for ${tag}.`);
}
