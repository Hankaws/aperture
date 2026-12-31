import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { AdminConsoleView } from "@/components/admin/admin-console";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteNav } from "@/components/site/site-nav";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { readAdminPage } from "@/lib/admin/page.api";
import { pageHead } from "@/lib/page-head";
import { cn } from "@/lib/utils";

/**
 * Internal company administration. The loader asks the server who is here:
 * signed-out visitors go to sign in, signed-in people without a staff role see
 * a neutral Access denied page, and only staff get the console. Nothing about
 * staff, users or the audit log is sent to anyone else.
 */
export const Route = createFileRoute("/admin")({
  loader: async () => {
    const state = await readAdminPage();
    // A real redirect, so a signed-out visitor never gets the page shell.
    if (state.state === "signed-out") throw redirect({ to: "/login", search: { next: "/admin" } });
    return state;
  },
  head: () => {
    const head = pageHead("admin");
    return { ...head, meta: [...head.meta, { name: "robots", content: "noindex, nofollow" }] };
  },
  component: AdminPage,
});

function AdminPage() {
  const state = Route.useLoaderData();

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip bg-bg text-fg">
      <SiteNav />
      <main id="main" className="flex-1">
        {state.state === "staff" ? (
          <AdminConsoleView staff={state} />
        ) : (
          <div className="mx-auto max-w-lg px-4 py-20 text-center sm:px-6">
            <h1 className="text-2xl font-medium tracking-tight">
              {state.state === "denied" ? "Access denied" : "Administration is unavailable"}
            </h1>
            <p className="mt-3 text-sm text-muted">
              {state.state === "denied"
                ? "This page is only for Aperture staff."
                : "Please try again in a moment."}
            </p>
            {state.state === "denied" && state.unconfirmed && (
              <p className="mt-3 text-sm text-muted">
                Staff need a confirmed email address, and the one on this account isn’t. Signing in
                with Google usually confirms it. X and older password accounts don’t. If you signed
                in with a password, add Google in Settings, under Plan.
              </p>
            )}
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              {state.state === "unavailable" && (
                <Button className="h-11" onClick={() => window.location.reload()}>
                  Try again
                </Button>
              )}
              <Link to="/" className={cn(buttonVariants({ variant: "outline" }), "h-11")}>
                Go to the home page
              </Link>
            </div>
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
