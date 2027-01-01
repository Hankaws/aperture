import { useState } from "react";
import { createFileRoute, Link, Navigate, redirect } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { AppShell } from "@/components/app/app-shell";
import { LearnMore } from "@/components/ui/learn-more";
import { ModelKeys } from "@/components/site/model-keys";
import { GithubAccountCard } from "@/components/site/github-account";
import { HostedChecksCard } from "@/components/site/hosted-checks";
import type { GithubAccount } from "@/lib/github/api";
import { SessionLimits } from "@/components/site/session-limits";
import { AgentTokens } from "@/components/site/agent-tokens";
import { ExternalAgents } from "@/components/site/external-agents";
import { McpServersCard } from "@/components/site/mcp-servers";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { authEnabled } from "@/lib/auth/client";
import { useAccount } from "@/lib/billing/use-account";
import { planById, planLine } from "@/lib/billing/plans";
import { showPricing } from "@/lib/billing/pricing-visible";
import { cn } from "@/lib/utils";
import { SettingsAdminLink, YourConsoles } from "@/components/site/your-consoles";
import { ConfirmEmail } from "@/components/site/confirm-email";
import { DeleteAccount } from "@/components/site/delete-account";
import { SavedProjects } from "@/components/site/saved-projects";
import { BillingCard } from "@/components/site/billing-card";
import { BillingUsagePanel } from "@/components/site/billing-usage";
import { AppearancePicker } from "@/components/site/appearance-picker";
import { Skeleton } from "@/components/ui/skeleton";
import { RestoredSettings } from "@/components/site/restored-settings";
import { AutonomySettings } from "@/components/site/autonomy-settings";
import { ProjectExecutionSettings } from "@/components/site/project-execution-settings";

type SettingsTab = "plan" | "models" | "limits" | "agents" | "appearance";

// Models first: it is what a new account needs (a key, or the hosted model).
const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: "models", label: "Models" },
  { id: "plan", label: "Plan" },
  { id: "limits", label: "Limits" },
  { id: "agents", label: "Agents" },
  { id: "appearance", label: "Appearance" },
];

/** A plan switch just sent to Polar, waiting for its webhook: "team-yearly". */
type SwitchedTo = "pro-monthly" | "pro-yearly" | "team-monthly" | "team-yearly";
const isSwitchedTo = (value: unknown): value is SwitchedTo =>
  value === "pro-monthly" ||
  value === "pro-yearly" ||
  value === "team-monthly" ||
  value === "team-yearly";
function switchTarget(value: SwitchedTo | undefined) {
  if (!value) return null;
  const [plan, period] = value.split("-") as ["pro" | "team", "monthly" | "yearly"];
  return { plan, period };
}

export const Route = createFileRoute("/settings")({
  validateSearch: (
    s: Record<string, unknown>,
  ): {
    tab: SettingsTab;
    checkout?: "done";
    switched?: SwitchedTo;
    google?: "added";
    error?: string;
  } => ({
    tab:
      s.tab === "plan" || s.tab === "limits" || s.tab === "agents" || s.tab === "appearance"
        ? (s.tab as SettingsTab)
        : ("models" as const),
    ...(s.checkout === "done" ? { checkout: "done" as const } : {}),
    ...(isSwitchedTo(s.switched) ? { switched: s.switched } : {}),
    // How somebody came back from adding Google: `addGoogle` in lib/auth/client.ts.
    ...(s.google === "added" ? { google: "added" as const } : {}),
    ...(typeof s.error === "string" && s.error ? { error: s.error.slice(0, 80) } : {}),
  }),
  // Whoever comes back from paying has a token of Polar's in the address that opens their billing
  // page. It goes before the page does: not into the history, not into a link from here.
  beforeLoad: ({ location, search: { tab, checkout, switched } }) => {
    if ("customer_session_token" in location.search)
      throw redirect({ to: "/settings", search: { tab, checkout, switched }, replace: true });
  },
  head: () => pageHead("settings"),
  component: SettingsPage,
});

function SettingsPage() {
  const { tab, checkout, switched, google, error } = Route.useSearch();
  const { account, setAccount, user, isPending, refresh, failed, loading } = useAccount();
  const [github, setGithub] = useState<GithubAccount | null>(null);

  if (isPending) {
    return (
      <div className="min-h-dvh bg-bg">
        <Skeleton className="mx-auto mt-16 h-64 max-w-3xl rounded-2xl" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" search={{ next: "/settings" }} />;
  }

  const plan = account ? planById(account.plan) : planById("hobby");

  return (
    <AppShell landmark={false}>
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <p className="text-xs font-medium tracking-[0.16em] text-subtle uppercase">Account</p>
        <div className="mt-2 flex items-center justify-between gap-3">
          <h1 className="text-3xl font-medium tracking-tight">Settings</h1>
          <YourConsoles key={user.id} />
        </div>
        <p className="mt-2 text-sm text-muted">
          Your plan, your model keys, your limits, your agents, and how pages look.
        </p>
        <LearnMore>
          <p>
            Every send uses your own key or endpoint, and you pick the model: there is no Auto. The
            session cap is on by default, in Limits.
          </p>
        </LearnMore>

        <nav
          aria-label="Settings"
          className="mt-8 flex gap-1 overflow-x-auto rounded-lg border border-border p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {TABS.map((item) => (
            <Link
              key={item.id}
              to="/settings"
              search={{ tab: item.id }}
              replace
              // Said here too: the page without a tab in its address shows the first one.
              aria-current={tab === item.id ? "page" : undefined}
              className={cn(
                "flex h-11 shrink-0 items-center justify-center rounded-md px-3 text-sm whitespace-nowrap",
                tab === item.id ? "bg-elevated text-fg" : "text-muted hover:text-fg",
              )}
            >
              {item.label}
            </Link>
          ))}
          {!user.isDevFallback && <SettingsAdminLink key={user.id} userId={user.id} />}
        </nav>

        {tab === "plan" && account && (
          <section className="mt-8 space-y-8">
            {authEnabled && (
              <ConfirmEmail key={user.id} added={google === "added"} problem={error} />
            )}
            <div className="rounded-2xl border border-border bg-surface p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm text-subtle">Current plan</p>
                  <p className="mt-1 text-2xl font-medium tracking-tight">{plan.name}</p>
                  <p className="mt-1 text-sm text-muted">{planLine(plan)}</p>
                </div>
                {showPricing && (
                  <Link
                    to="/pricing"
                    className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                  >
                    See plans
                  </Link>
                )}
              </div>
              <div className="mt-6">
                <p className="text-xs text-subtle">
                  {account.keyCount} of {account.byokSlots} key slots used.
                </p>
                <LearnMore>
                  <p>
                    One send is one call on the key you picked, including the whole tool loop.
                    {account.tab
                      ? " Tab ghost-text uses your key."
                      : " Tab ghost-text is not on this plan."}
                  </p>
                </LearnMore>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                <Link
                  to="/settings"
                  search={{ tab: "models" }}
                  className={cn(buttonVariants({ size: "sm" }))}
                >
                  Connect a key
                </Link>
                <Link to="/app" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
                  Open editor
                </Link>
              </div>
            </div>
            <BillingCard
              key={`billing-${user.id}`}
              userId={user.id}
              account={account}
              justPaid={checkout === "done"}
              switching={switchTarget(switched)}
              refresh={refresh}
            />
            <BillingUsagePanel
              key={JSON.stringify([user.id, account.plan])}
              userId={user.id}
              checkoutOpen={
                !user.isDevFallback && !loading && !failed && account.checkoutOpen === true
              }
              refreshAccount={refresh}
            />
            <GithubAccountCard onAccount={setGithub} />
            <HostedChecksCard connected={github?.connected ?? null} />
          </section>
        )}

        {tab === "models" && account && (
          <section className="mt-8">
            <ModelKeys account={account} onAccount={setAccount} />
          </section>
        )}

        {tab === "limits" && account && (
          <section className="mt-8">
            <SessionLimits account={account} onAccount={setAccount} />
          </section>
        )}

        {tab === "agents" && account && (
          <section className="mt-8 space-y-8">
            <RestoredSettings />
            <AutonomySettings />
            <ProjectExecutionSettings />
            <AgentTokens />
            <ExternalAgents account={account} />
            <McpServersCard />
          </section>
        )}

        {tab === "appearance" && (
          <section className="mt-8">
            <div className="rounded-2xl border border-border bg-surface p-5">
              <h2 className="text-lg font-medium tracking-tight">Appearance</h2>
              <p className="mt-1 text-sm text-muted">
                Kept in this browser, for every page. ⌘K and the editor&apos;s palette offer the
                same.
              </p>
              <AppearancePicker className="mt-5 space-y-4" />
            </div>
          </section>
        )}

        {!account && failed && (
          <div role="status" className="mt-8 rounded-2xl border border-border bg-surface p-5">
            <p className="text-sm text-muted">
              {failed === "signed-out"
                ? "You are signed out. Sign in again to see your account."
                : "Could not load your account. Aperture keeps trying by itself."}
            </p>
            <Button
              className="mt-3"
              variant="outline"
              disabled={loading}
              // Loaded again, the page sees that nobody is signed in, and brings the person back here after.
              onClick={() => (failed === "signed-out" ? window.location.reload() : void refresh())}
            >
              {failed === "signed-out" ? "Sign in" : "Try now"}
            </Button>
          </div>
        )}
        {!account && !failed && tab !== "appearance" && (
          <Skeleton className="mt-8 h-48 rounded-2xl" />
        )}
        {/* With the account, under Plan: not under every tab, where it sat below a theme picker. */}
        {user && tab === "plan" && (
          <>
            <SavedProjects />
            <DeleteAccount />
          </>
        )}
      </main>
    </AppShell>
  );
}
