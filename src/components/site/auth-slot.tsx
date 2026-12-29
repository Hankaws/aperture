import { Link } from "@tanstack/react-router";
import { UserButton } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

export function AuthSlot({
  compact = false,
  plain = false,
}: {
  compact?: boolean;
  plain?: boolean;
}) {
  const { user, isPending } = useCurrentUserState();
  if (isPending) {
    // The bar's "Open →" is a short text link. A wide pill here jumps the nav when the session settles.
    if (plain) return <Skeleton className="h-4 w-14 rounded-full" aria-hidden />;
    return (
      <Skeleton className={cn("rounded-lg", compact ? "h-8 w-8 rounded-full" : "h-10 w-28")} />
    );
  }
  if (user) {
    return (
      <div className="flex min-w-0 items-center gap-3 min-[380px]:gap-5">
        {!compact && (
          <Link
            to="/app"
            className={
              plain
                ? "inline-flex min-h-6 items-center text-sm text-fg hover:text-muted"
                : cn(buttonVariants({ size: "sm" }), "hidden sm:inline-flex")
            }
          >
            {plain ? "Open →" : "Open editor"}
          </Link>
        )}
        {/* The site's bar has no room for a name and Sign out: they are in the avatar's menu. */}
        <UserButton compact={compact || plain} />
      </div>
    );
  }
  if (plain) {
    // The editor needs no account: "Open" goes straight there. Sign-in is for sending and saving.
    return (
      <Link
        to="/app"
        className="inline-flex min-h-6 items-center shrink-0 text-sm text-fg hover:text-muted"
      >
        Open →
      </Link>
    );
  }
  if (compact) {
    return (
      <Link
        to="/login"
        search={{ next: "/app" }}
        className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-7 px-2.5 text-xs")}
      >
        Sign in
      </Link>
    );
  }
  return (
    <div className="flex items-center gap-2">
      {/* Same page as Start free; dropped on the narrowest phones so the bar fits. */}
      <Link
        to="/login"
        search={{ next: "/app" }}
        className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "hidden sm:inline-flex")}
      >
        Sign in
      </Link>
      <Link to="/login" search={{ next: "/app" }} className={cn(buttonVariants({ size: "sm" }))}>
        Start free
      </Link>
    </div>
  );
}
