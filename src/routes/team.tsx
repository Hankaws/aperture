import { createFileRoute, Navigate } from "@tanstack/react-router";
import { AppShell } from "@/components/app/app-shell";
import { TeamConsole } from "@/components/site/team-console";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccount } from "@/lib/billing/use-account";
import { pageHead } from "@/lib/page-head";

export const Route = createFileRoute("/team")({
  head: () => pageHead("team"),
  component: TeamPage,
});

function TeamPage() {
  const { user, isPending } = useAccount();
  if (isPending)
    return (
      <div className="min-h-dvh bg-bg">
        <Skeleton className="mx-auto mt-16 h-64 max-w-3xl rounded-2xl" />
      </div>
    );
  if (!user) return <Navigate to="/login" search={{ next: "/team" }} />;
  return (
    <AppShell landmark={false}>
      <main id="main" className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <p className="text-xs font-medium tracking-[0.16em] text-subtle uppercase">Account</p>
        <h1 className="mt-2 text-3xl font-medium tracking-tight">Team console</h1>
        <p className="mt-2 text-sm text-muted">
          Who is in your team, what each person may do, and what changed.
        </p>
        <TeamConsole />
      </main>
    </AppShell>
  );
}
