import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { FolderOpen, Github, X } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import { FIRST_RUN_KEY, firstRunTips, firstRunVisible } from "@/lib/editor/first-run";
import { useIdeUi } from "@/lib/ui-store";
import { pickFolder } from "@/lib/workspace/import-bridge";
import { cn } from "@/lib/utils";

/**
 * Three things a first visit to the editor needs, above Composer's
 * suggestions: what the checks do, how to bring your own code, and what
 * model answers. Dismissed once, it stays dismissed in this browser.
 */
export function FirstRunGuide({ replay, onFindBugs }: { replay: boolean; onFindBugs?: () => void }) {
  // Hidden until the browser says otherwise, so the server render and a returning visitor never flash it.
  const [visible, setVisible] = useState(false);
  const setGithubOpen = useIdeUi((s) => s.setGithubOpen);
  const setHelpOpen = useIdeUi((s) => s.setHelpOpen);

  useEffect(() => {
    setVisible(firstRunVisible(() => window.localStorage.getItem(FIRST_RUN_KEY)));
  }, []);

  if (!visible) return null;

  function dismiss() {
    setVisible(false);
    try {
      window.localStorage.setItem(FIRST_RUN_KEY, "1");
    } catch {
      // Storage blocked: it stays closed for this page.
    }
  }

  const tips = firstRunTips(replay);
  return (
    <section
      // On a phone it comes after the suggestions: above them, it filled the screen and pushed them out of sight.
      className="relative rounded-xl border border-border bg-elevated p-3 max-md:order-last"
      aria-labelledby="first-run-title"
      data-first-run
    >
      <button
        type="button"
        aria-label="Dismiss the guide"
        title="Dismiss"
        onClick={dismiss}
        className="absolute top-2 right-2 grid size-7 place-items-center rounded-md text-subtle hover:bg-bg hover:text-fg"
      >
        <X className="size-3.5" />
      </button>
      <h2 id="first-run-title" className="pr-8 text-sm font-medium text-fg">
        New here? Three things to know
      </h2>
      <ol className="mt-2 space-y-2.5">
        {tips.map((tip, i) => (
          <li key={tip.id} className="flex gap-2.5" data-tip={tip.id}>
            <span
              className="mt-px grid size-5 shrink-0 place-items-center rounded-full border border-border bg-bg text-[11px] text-muted"
              aria-hidden
            >
              {i + 1}
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-fg">{tip.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-pretty text-muted">{tip.body}</p>
              {tip.id === "checks" && onFindBugs && (
                <div className="mt-1.5">
                  <button
                    type="button"
                    onClick={onFindBugs}
                    className={cn(buttonVariants({ size: "sm", variant: "outline" }), "h-7 text-xs")}
                  >
                    Find bugs in this project
                  </button>
                </div>
              )}
              {tip.id === "own-code" && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => pickFolder()}
                    className={cn(
                      buttonVariants({ size: "sm", variant: "outline" }),
                      "h-7 gap-1.5 text-xs",
                    )}
                  >
                    <FolderOpen className="size-3.5" aria-hidden />
                    Open a folder
                  </button>
                  <button
                    type="button"
                    onClick={() => setGithubOpen(true)}
                    className={cn(
                      buttonVariants({ size: "sm", variant: "outline" }),
                      "h-7 gap-1.5 text-xs",
                    )}
                  >
                    <Github className="size-3.5" aria-hidden />
                    Open from GitHub
                  </button>
                </div>
              )}
              {tip.id === "model" && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {replay ? (
                    <Link
                      to="/bot"
                      className={cn(
                        buttonVariants({ size: "sm", variant: "outline" }),
                        "h-7 text-xs",
                      )}
                    >
                      Aperture Bot
                    </Link>
                  ) : (
                    <Link
                      to="/settings"
                      search={{ tab: "models" }}
                      className={cn(
                        buttonVariants({ size: "sm", variant: "outline" }),
                        "h-7 text-xs",
                      )}
                    >
                      Add a key
                    </Link>
                  )}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={dismiss}
          className={cn(buttonVariants({ size: "sm" }), "h-7 text-xs")}
        >
          Got it
        </button>
        <button
          type="button"
          onClick={() => setHelpOpen(true)}
          className="inline-flex min-h-6 items-center text-xs text-muted underline-offset-2 hover:text-fg hover:underline"
        >
          How this editor works
        </button>
      </div>
    </section>
  );
}
