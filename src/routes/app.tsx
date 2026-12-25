import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { IdeShell } from "@/components/ide/ide-shell";
import { AppShell } from "@/components/app/app-shell";
import { authEnabled } from "@/lib/auth/client";
import { DATA_GOES_EVENT } from "@/lib/auth/local-user-data";
import { ensureVisitor } from "@/lib/auth/visitor.api";
import { flushWorkspacePersist, useWorkspace } from "@/lib/workspace/store";
import { startWorkspaceSync } from "@/lib/workspace/sync-controller";
import { repoSlugOk } from "@/lib/workspace/project";

/** Per tab: once the cookie is set, later navigations have nothing to ask for. */
let visitorReady = false;

export const Route = createFileRoute("/app")({
  // With sign-in off, settle this browser's visitor id before the editor's
  // first parallel requests, so they all land on the same anonymous user.
  beforeLoad: async () => {
    if (authEnabled) return;
    if (typeof window !== "undefined") {
      if (visitorReady) return;
      visitorReady = true;
    }
    await ensureVisitor();
  },
  // `talk`: Chat is this project's thread. `open`: a repository to open, from Check a PR.
  validateSearch: (s: Record<string, unknown>): { talk?: true; open?: string } => {
    const out: { talk?: true; open?: string } = {};
    if (s.talk === true || s.talk === "true" || s.talk === "1" || s.talk === 1) out.talk = true;
    if (typeof s.open === "string" && repoSlugOk(s.open)) out.open = s.open;
    return out;
  },
  // Code-split like every other route: the editor is most of the client
  // code, and the landing page must not download it.
  head: () => pageHead("app"),
  component: AppEditor,
});

function AppEditor() {
  const hydrate = useWorkspace((s) => s.hydrate);
  const { talk, open } = Route.useSearch();

  useEffect(() => {
    hydrate();
    const flush = () => flushWorkspacePersist();
    window.addEventListener("pagehide", flush);
    window.addEventListener(DATA_GOES_EVENT, flush);
    const stop = startWorkspaceSync();
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener(DATA_GOES_EVENT, flush);
      flush();
      stop();
    };
  }, [hydrate]);

  return (
    <AppShell scroll={false} bar={false} landmark={false}>
      <IdeShell talk={talk === true} openRepo={open ?? null} />
    </AppShell>
  );
}
