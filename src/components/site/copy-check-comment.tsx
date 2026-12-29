import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { countOnce } from "@/lib/count-once";

export function CopyCheckComment({ comment }: { comment: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  const fallback = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    return () => window.clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    if (state === "failed") fallback.current?.select();
  }, [state]);

  async function copy() {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(comment);
      setState("copied");
      countOnce("result-shared");
      timer.current = window.setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("failed");
    }
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
        {state === "copied" ? (
          <Check className="size-4" aria-hidden />
        ) : (
          <Copy className="size-4" aria-hidden />
        )}
        {state === "copied" ? "Copied" : "Copy PR comment"}
      </Button>
      <span role="status" className={state === "failed" ? "text-sm text-danger" : "sr-only"}>
        {state === "copied"
          ? "PR comment copied."
          : state === "failed"
            ? "Could not copy it. Select the comment and copy it yourself."
            : ""}
      </span>
      {state === "failed" && (
        <textarea
          ref={fallback}
          readOnly
          aria-label="PR comment"
          value={comment}
          rows={6}
          className="w-full basis-full rounded-lg border border-border bg-bg p-3 font-mono text-xs leading-relaxed text-fg"
        />
      )}
    </div>
  );
}
