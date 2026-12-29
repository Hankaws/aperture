import { useRef } from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { Reveal } from "./reveal";
import { reachedSteps, usePreviewLoop } from "./use-preview-loop";
import { Frame } from "./story";
import { usePrefersReducedMotion } from "./use-reduced-motion";

const ROWS = [
  { title: "Jump to where a name is defined", key: "F12" },
  { title: "Rename a symbol across the project", key: "F2" },
  { title: "Find every place it is used", key: "Shift F12" },
  { title: "Open any file or symbol", key: "⌘P" },
] as const;

const EDITOR_AT = [140, 460, 800, 1060, 1320, 1580] as const;
const EDITOR_PLAY_MS = 1840;

export function EditorStory() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();
  const loop = usePreviewLoop(ref, reduced, EDITOR_PLAY_MS, EDITOR_AT, 3000, 600);
  const step = reduced ? 6 : loop.resetting ? 0 : reachedSteps(loop, EDITOR_AT);
  const sweepIndex = !reduced && loop.playMs < EDITOR_PLAY_MS && step > 0 ? step - 1 : -1;
  // The sweep reaches the incomplete call on its second step.
  const diagnostic = step >= 2;

  return (
    <section id="editor" className="mt-4">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-5">
        <Reveal
          card
          sheen
          className="grid w-full items-center gap-10 rounded-3xl bg-surface p-6 sm:p-10 lg:grid-cols-2 lg:gap-12"
        >
          <div>
            <p className="mb-4 text-xs font-medium tracking-[0.16em] text-subtle uppercase">
              Editor
            </p>
            <h2 className="max-w-md text-[clamp(2.6rem,5vw,4.25rem)] leading-[0.95] font-medium tracking-[-0.03em] text-balance">
              The editor knows your code.
            </h2>
            <p className="mt-5 max-w-sm text-lg text-muted">
              The TypeScript compiler runs in your tab. Nothing to install.
            </p>
            <Link to="/editor" className="mt-6 inline-block text-fg">
              Tour the editor →
            </Link>
          </div>
          <div ref={ref} className="mo-preview-enter">
            <Frame title="store.ts">
              <div className="font-mono text-sm">
                <div
                  className={cn(
                    "mo-editor-callout w-fit max-w-full rounded-md border border-border bg-bg px-2.5 py-1.5 text-xs text-muted shadow-[var(--shadow-float)] [overflow-wrap:anywhere]",
                    sweepIndex === 0 && "mo-scan-active",
                    diagnostic && "mo-editor-lit",
                  )}
                >
                  listTasks(page: number,{" "}
                  <span className="font-semibold whitespace-nowrap text-fg underline underline-offset-4">
                    pageSize: number
                  </span>
                  ): Task[]
                </div>
                <p
                  className={cn(
                    "mo-code-line mt-3 truncate px-2 py-1 text-muted",
                    sweepIndex === 1 && "mo-scan-active",
                    diagnostic && "mo-code-error",
                  )}
                >
                  <span className="text-fg">const</span> page ={" "}
                  <span className="mo-editor-error-token">
                    listTasks(0,
                    <span className="ml-px inline-block h-4 w-px translate-y-0.5 animate-pulse bg-fg" />
                    )
                    <span className="mo-editor-squiggle" aria-hidden="true" />
                  </span>
                </p>
                <div className="mt-2 h-8 px-2 font-sans">
                  <p
                    className={cn(
                      "mo-editor-error inline-flex max-w-full items-center gap-2 rounded-full px-2.5 py-1 text-xs leading-5",
                      diagnostic && "mo-editor-error-on",
                    )}
                    aria-hidden={!diagnostic}
                  >
                    <span className="size-1.5 shrink-0 rounded-full bg-danger" aria-hidden="true" />
                    <span className="truncate">Missing argument: pageSize</span>
                  </p>
                </div>
              </div>
              <ul className="mt-4 divide-y divide-border border-t border-border">
                {ROWS.map((row, i) => (
                  <li
                    key={row.key}
                    className={cn(
                      "mo-scan mo-ide-row flex items-baseline justify-between gap-4 px-2 py-3",
                      sweepIndex === i + 2 && "mo-scan-active",
                    )}
                  >
                    <span className="text-fg">{row.title}</span>
                    <kbd
                      className={cn(
                        "mo-editor-key shrink-0 rounded-md border border-border bg-bg px-2 py-0.5 font-mono text-xs text-muted",
                        sweepIndex === i + 2 && "mo-editor-key-on",
                      )}
                    >
                      {row.key}
                    </kbd>
                  </li>
                ))}
              </ul>
            </Frame>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
