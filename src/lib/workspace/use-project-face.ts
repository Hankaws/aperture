import { useLayoutEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useWorkspace, DEMO_SYNC_HASH } from "./store";
import { workspaceHash } from "./sync";
import {
  couldBeFreshDemo,
  PROJECT_STARTED_EVENT,
  projectFace,
  readProjectStarted,
  type ProjectFace,
} from "./project";

type FaceSource = {
  name: string;
  github: { owner: string; repo: string } | null;
  messages: readonly unknown[];
  commits: readonly unknown[];
  files: Record<string, string>;
};

let hydrated = false;

export function hydrateProjectOnce() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  useWorkspace.getState().hydrate();
}

function faceOf(source: FaceSource, started: boolean): ProjectFace {
  const github = source.github ? { owner: source.github.owner, repo: source.github.repo } : null;
  const cheap = couldBeFreshDemo({
    name: source.name,
    github,
    messages: source.messages,
    commits: source.commits,
    started,
  });
  // The seeded demo is small. A real repository fails the cheap checks and is not hashed.
  const sameFiles = cheap && workspaceHash(source.name, source.files) === DEMO_SYNC_HASH;
  return projectFace({
    name: source.name,
    github,
    messages: source.messages,
    commits: source.commits,
    started,
    sameFiles,
  });
}

/** The open project, after this browser's saved workspace is read. */
export function useProjectFace(): ProjectFace {
  // False on the first render so the server and the browser match. The layout effect corrects it before paint.
  const [started, setStarted] = useState(false);
  useLayoutEffect(() => {
    hydrateProjectOnce();
    const sync = () => setStarted(readProjectStarted());
    sync();
    window.addEventListener(PROJECT_STARTED_EVENT, sync);
    return () => window.removeEventListener(PROJECT_STARTED_EVENT, sync);
  }, []);
  return useWorkspace(useShallow((s) => faceOf(s, started)));
}

/** For a layout effect that needs the saved flag immediately, not the first-render value. */
export function projectFaceNow(): ProjectFace {
  const source = useWorkspace.getState();
  return faceOf(source, readProjectStarted());
}
