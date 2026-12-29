import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { inAppBrowser } from "@/lib/in-app-browser";

/** This page's address, without what an earlier try at signing in left in it. */
function ownAddress(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete("error");
  return url.href;
}

/**
 * Shown to whoever signs in from a link they opened inside another app: Google refuses there,
 * on a page of its own that says no more than an error code.
 */
export function InAppNote() {
  const [here] = useState(() =>
    typeof navigator === "undefined"
      ? null
      : inAppBrowser(
          navigator.userAgent,
          (navigator as { standalone?: boolean }).standalone === true,
        ),
  );
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  if (!here) return null;
  const { app, browser } = here;

  async function copy() {
    try {
      await navigator.clipboard.writeText(ownAddress());
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  return (
    <div role="note" className="mt-4 rounded-lg border border-border bg-elevated p-3 text-sm">
      <p className="font-medium text-fg">
        Google sign-in doesn&apos;t work inside {app ?? "another app"}.
      </p>
      <p className="mt-1 leading-relaxed text-muted">
        Open this page in {browser} instead: pick “Open in browser” from{" "}
        {app ? `${app}'s` : "the app's"} menu, or copy the link and paste it there.
      </p>
      {state === "failed" ? (
        <p className="mt-2 font-mono text-xs text-fg select-all [overflow-wrap:anywhere]">
          {ownAddress()}
        </p>
      ) : (
        <Button variant="outline" size="sm" className="mt-3" onClick={() => void copy()}>
          {state === "copied" ? (
            <Check className="size-3.5" aria-hidden />
          ) : (
            <Copy className="size-3.5" aria-hidden />
          )}
          {state === "copied" ? "Link copied" : "Copy the link"}
        </Button>
      )}
    </div>
  );
}
