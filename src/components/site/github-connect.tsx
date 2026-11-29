import { Github } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import { GITHUB_CONNECT_PATH } from "@/lib/github/oauth";
import { cn } from "@/lib/utils";

/** The button: a full page visit to GitHub's approval screen, and back to `next`. */
export function ConnectWithGithub({ next, className }: { next: string; className?: string }) {
  return (
    <a
      href={`${GITHUB_CONNECT_PATH}?next=${encodeURIComponent(next)}`}
      className={cn(buttonVariants({ size: "sm" }), "gap-1.5", className)}
      data-github-connect
    >
      <Github className="size-4" aria-hidden />
      Connect with GitHub
    </a>
  );
}
