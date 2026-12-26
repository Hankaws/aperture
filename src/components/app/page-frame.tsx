import { lazy, Suspense, type ReactNode } from "react";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteNav } from "@/components/site/site-nav";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

/**
 * The signed-in frame pulls in the workspace store, the checks and the parser.
 * It loads only once someone is signed in, so a signed-out visit to Check,
 * Docs, Proof, the scoreboard or Bot does not download the editor's code.
 */
const SignedInShell = lazy(() => import("./app-shell").then((m) => ({ default: m.AppShell })));

/**
 * A page of the app, which has its own `<main>`: in the sidebar frame once
 * signed in, and on the site, with its bar and footer, before. While sign-in
 * settles, the page alone.
 */
export function PageFrame({ children }: { children: ReactNode }) {
  const { user, isPending } = useCurrentUserState();
  if (user) {
    const plain = <div className="min-h-dvh bg-bg text-fg">{children}</div>;
    return (
      <Suspense fallback={plain}>
        <SignedInShell landmark={false}>{children}</SignedInShell>
      </Suspense>
    );
  }
  if (isPending) return <div className="min-h-dvh bg-bg text-fg">{children}</div>;
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <SiteNav />
      {children}
      <SiteFooter />
    </div>
  );
}
