import { END_ON_GITHUB, type TokenLeft } from "@/lib/github/token-left";
import { cn } from "@/lib/utils";

/** After Disconnect, for a token that only its owner can end. */
export function TokenLeftNote({ left, className }: { left: TokenLeft; className?: string }) {
  return (
    <p className={cn("text-xs text-pretty text-muted", className)}>
      Aperture no longer has your token, but it still works. If nothing else uses it,{" "}
      <a
        href={END_ON_GITHUB[left]}
        target="_blank"
        rel="noreferrer"
        className="text-accent underline underline-offset-2"
      >
        {left === "app" ? "revoke the app it came from on GitHub" : "delete it on GitHub"}
      </a>
      .
    </p>
  );
}
