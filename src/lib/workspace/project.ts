import { DEMO_WORKSPACE_NAME } from "./demo-name.ts";

/** Set once this browser leaves the empty start (demo, an example, or a real project). */
export const PROJECT_STARTED_KEY = "aperture-project-started";
export const PROJECT_STARTED_EVENT = "aperture-project-started";

/** Sent when the account has a project that the open one's list does not show yet. */
export const PROJECTS_EVENT = "aperture-projects";

export type ProjectGithub = { owner: string; repo: string };

export type ProjectFaceInput = {
  name: string;
  github: ProjectGithub | null;
  messages: readonly unknown[];
  commits: readonly unknown[];
  /** True after Try the demo, an example, or opening a project. */
  started: boolean;
  /**
   * True when the files still hash to the seeded demo.
   * Callers hash only when `couldBeFreshDemo` is true, so a real repo is not hashed on every keystroke.
   */
  sameFiles: boolean;
};

/** What the sidebar and the editor say about the open project. */
export type ProjectFace = {
  /** The untouched demo, before anyone claims it. */
  fresh: boolean;
  /** Null while fresh. Otherwise owner/repo, or the workspace name. */
  label: string | null;
  /** owner/repo when Chat should open that bot. Null keeps personal chat. */
  repo: string | null;
};

export function repoSlug(github: ProjectGithub | null): string | null {
  if (!github) return null;
  const owner = github.owner.trim();
  const repo = github.repo.trim();
  if (!owner || !repo) return null;
  return `${owner}/${repo}`;
}

/** Cheap checks only. No file hash. */
export function couldBeFreshDemo(input: Omit<ProjectFaceInput, "sameFiles">): boolean {
  return (
    !input.started &&
    repoSlug(input.github) == null &&
    input.messages.length === 0 &&
    input.commits.length === 0 &&
    input.name === DEMO_WORKSPACE_NAME
  );
}

export function projectFace(input: ProjectFaceInput): ProjectFace {
  const repo = repoSlug(input.github);
  if (couldBeFreshDemo(input) && input.sameFiles) {
    return { fresh: true, label: null, repo: null };
  }
  const label = repo ?? input.name.trim();
  return { fresh: false, label: label || null, repo };
}

/**
 * Where Chat goes. A GitHub project has one conversation, and it is Composer's:
 * Chat opens that thread. With no project yet, or a folder that is not on
 * GitHub, Chat stays your own.
 */
export function chatTarget(face: Pick<ProjectFace, "fresh" | "repo">): "project" | "own" {
  return !face.fresh && face.repo ? "project" : "own";
}

/** The editor is showing that thread (`/app?talk=true`), not the files. */
export function isProjectTalk(search: string): boolean {
  const talk = new URLSearchParams(search.replace(/^\?/, "")).get("talk");
  return talk === "true" || talk === "1";
}

/** Remembered across sign-in, so Check a PR can open the repository after it. */
export const OPEN_REPO_KEY = "aperture-open-repo";

/** Remembered across sign-in, so Check every new change comes back to this result. */
export const CHECK_RETURN_KEY = "aperture-check-return";

const REPO_SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function repoSlugOk(raw: string): boolean {
  return REPO_SLUG.test(raw);
}

export function rememberOpenRepo(slug: string): void {
  if (typeof window === "undefined" || !repoSlugOk(slug)) return;
  try {
    sessionStorage.setItem(OPEN_REPO_KEY, slug);
  } catch {
    // Storage blocked: the sign-in return opens the editor with nothing waiting.
  }
}

/** Reads and clears the repository waiting to be opened. */
export function takeOpenRepo(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(OPEN_REPO_KEY);
    sessionStorage.removeItem(OPEN_REPO_KEY);
    return raw && repoSlugOk(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function rememberCheckReturn(pr: string): void {
  if (typeof window === "undefined" || !pr || pr.length > 300) return;
  try {
    sessionStorage.setItem(CHECK_RETURN_KEY, pr);
  } catch {
    // Storage blocked: sign-in returns to Check a PR with nothing waiting.
  }
}

export function takeCheckReturn(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(CHECK_RETURN_KEY);
    sessionStorage.removeItem(CHECK_RETURN_KEY);
    return raw && raw.length <= 300 ? raw : null;
  } catch {
    return null;
  }
}

export type ProjectOpen =
  /** Nothing open yet. Take the files. */
  | { kind: "open" }
  /** This GitHub repository is already open. Leave the thread and the files. */
  | { kind: "keep" }
  /** A different project is open. Ask before the thread goes. */
  | { kind: "ask"; current: string; next: string }
  /** A link asked, and nothing is open yet. Ask before anything is fetched. */
  | { kind: "confirm"; next: string };

/**
 * What opening something does to the one project. The same GitHub repository
 * stays. Anything else, once a project is open, waits for a yes. The empty
 * start does not ask, unless the open arrived from a link: nothing is fetched
 * until the person says so.
 */
export function projectOpen(
  current: Pick<ProjectFace, "fresh" | "label" | "repo">,
  next: { label: string; repo: string | null },
  fromLink = false,
): ProjectOpen {
  if (current.fresh || !current.label) {
    if (fromLink && next.repo) return { kind: "confirm", next: next.repo };
    return { kind: "open" };
  }
  if (current.repo && next.repo && current.repo === next.repo) return { kind: "keep" };
  const label = (next.repo ?? next.label).trim();
  return { kind: "ask", current: current.label, next: label || current.label };
}

/** Who still has the open project once another one is in its place. */
export type KeptBy = "account" | "earlier" | "browser" | "unsaved" | "unknown";

/**
 * What the person reads before another project takes the place of the open one. `keptBy` is null
 * while its last changes are on their way to the account, "earlier" when this browser keeps it among
 * the earlier ones, and "browser" when it has no room for that and there is no account.
 */
export function replaceWords(
  open: { current: string; next: string; thread: boolean; secrets: boolean },
  keptBy: KeptBy | null,
  saving = false,
): string {
  const { current, next, thread, secrets } = open;
  const opening = `${current} is open. Opening ${current === next ? "this folder" : next} replaces it`;
  const changes = (whose: string) => (thread ? `${whose} and the thread` : whose);
  switch (keptBy) {
    case "account": {
      const without = [thread && "the thread", secrets && "its secret files, such as .env"];
      const rest = without.filter(Boolean).join(" and ");
      return `${opening} here. It stays in your account${rest && `, without ${rest}`}.`;
    }
    case "earlier":
      return `${opening} here. It stays in this browser${secrets ? ", without its secret files, such as .env" : ""}. The Open project menu lists the last three.`;
    case "browser":
      return `${opening}. ${changes("Your changes")} are only in this browser, so they go.`;
    case "unsaved":
      return `${opening}. ${changes("Your last changes")} are not in your account, so they go.`;
    case "unknown":
      return `${opening}.${thread ? " The thread here goes." : ""}`;
    case null:
      return `${opening}.${saving ? " Your last changes are being saved…" : ""}`;
  }
}

export function readProjectStarted(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(PROJECT_STARTED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Remember that this browser left the empty start. A second call does nothing. */
export function markProjectStarted(): void {
  if (typeof window === "undefined") return;
  try {
    if (window.localStorage.getItem(PROJECT_STARTED_KEY) === "1") return;
    window.localStorage.setItem(PROJECT_STARTED_KEY, "1");
  } catch {
    // Storage blocked: this page still leaves the empty start.
  }
  window.dispatchEvent(new Event(PROJECT_STARTED_EVENT));
}
