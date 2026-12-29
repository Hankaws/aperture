import { lazy, Suspense, useState, type ReactNode } from "react";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteNav } from "@/components/site/site-nav";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { FRAME } from "./frame";
import { DrawerContext } from "./sidebar-context";

/**
 * The signed-in frame pulls in the workspace store, the checks and the parser.
 * It loads only once someone is signed in, so a signed-out visit to Check,
 * Docs, Proof, the scoreboard or Bot does not download the editor's code.
 */
const ShellSide = lazy(() => import("./app-shell").then((m) => ({ default: m.ShellSide })));
const ShellBar = lazy(() => import("./app-shell").then((m) => ({ default: m.ShellBar })));

/**
 * A page of the app, which has its own `<main>`: in the sidebar frame once
 * signed in, and on the site, with its bar and footer, before. While sign-in
 * settles, the page alone.
 *
 * The page stays where it is while the frame around it changes. Built anew it
 * would lose what somebody has typed by then, and ask for everything twice.
 * So all three are the same boxes, and what comes and goes has a key.
 */
export function PageFrame({ children }: { children: ReactNode }) {
  const { user, isPending } = useCurrentUserState();
  const [drawer, setDrawer] = useState(false);
  const signedIn = Boolean(user);
  // The site's bar has its place from the start, so that the page does not jump when it comes.
  const site = !signedIn && !isPending;
  return (
    <DrawerContext.Provider value={signedIn ? () => setDrawer(true) : null}>
      <div className={signedIn ? FRAME.window : "min-h-dvh bg-bg text-fg"}>
        {signedIn && (
          <Suspense key="side" fallback={<SidePlace />}>
            <ShellSide drawer={drawer} onDrawer={setDrawer} />
          </Suspense>
        )}
        <div key="column" className={signedIn ? FRAME.column : undefined}>
          {signedIn && (
            <Suspense key="bar" fallback={<BarPlace />}>
              <ShellBar onDrawer={setDrawer} />
            </Suspense>
          )}
          {site && <SiteNav key="nav" />}
          {isPending && <div key="nav-place" aria-hidden className="h-14" />}
          <div key="page" className={signedIn ? FRAME.page : undefined}>
            {children}
          </div>
          {site && <SiteFooter key="footer" />}
        </div>
      </div>
    </DrawerContext.Provider>
  );
}

/** The sidebar's place and the phone's bar's while they load, so that the page does not move twice. */
function SidePlace() {
  return (
    <div aria-hidden className="hidden w-64 shrink-0 border-r border-border bg-surface md:block" />
  );
}

function BarPlace() {
  return <div aria-hidden className="h-12 shrink-0 border-b border-border md:hidden" />;
}
