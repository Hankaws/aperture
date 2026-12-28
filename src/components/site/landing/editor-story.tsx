import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { Reveal } from "./reveal";
import { useInView } from "./use-in-view";
import { Frame } from "./story";
import { usePrefersReducedMotion } from "./use-reduced-motion";

const ROWS = [
  { title: "Jump to where a name is defined", key: "F12" },
  { title: "Rename a symbol across the project", key: "F2" },
  { title: "Find every place it is used", key: "Shift F12" },
  { title: "Open any file or symbol", key: "⌘P" },
] as const;

export function EditorStory() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { threshold: 0.25 });
  const reduced = usePrefersReducedMotion();
  const [step, setStep] = useState(reduced ? 6 : 0);
  const [sweepIndex, setSweepIndex] = useState(-1);

  useEffect(() => {
    if (reduced) {
      setStep(6);
      setSweepIndex(-1);
      return;
    }
    if (!inView) return;
    const timers: number[] = [];
    [100, 260, 420, 540, 660, 780].forEach((ms, i) => {
      timers.push(window.setTimeout(() => setStep(i + 1), ms));
    });
    ROWS.forEach((_, i) => {
      timers.push(window.setTimeout(() => setSweepIndex(i), 960 + i * 260));
    });
    timers.push(window.setTimeout(() => setSweepIndex(-1), 960 + ROWS.length * 260));
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [inView, reduced]);

  const stage = (at: number) => cn("mo-stage", step < at && "mo-stage-hidden");

  return (
    <section id="editor" className="mt-4 px-4 sm:px-5">
      <Reveal
        card
        sheen
        className="mx-auto grid max-w-6xl items-center gap-10 rounded-3xl bg-surface p-6 sm:p-10 lg:grid-cols-2 lg:gap-12"
      >
        <div>
          <p className="mb-4 text-xs font-medium tracking-[0.16em] text-subtle uppercase">Editor</p>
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
        <div ref={ref}>
          <Frame title="store.ts">
            <div className="font-mono text-sm">
              <div
                className={cn(
                  "w-fit max-w-full rounded-md border border-border bg-bg px-2.5 py-1.5 text-xs text-muted shadow-[var(--shadow-float)] [overflow-wrap:anywhere]",
                  stage(1),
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
                  step >= 2 && "mo-active",
                  stage(2),
                )}
              >
                <span className="text-fg">const</span> page = listTasks(0,
                <span className="ml-px inline-block h-4 w-px translate-y-0.5 animate-pulse bg-fg" />
                )
              </p>
            </div>
            <ul className="mt-6 divide-y divide-border border-t border-border">
              {ROWS.map((row, i) => (
                <li
                  key={row.key}
                  className={cn(
                    "mo-ide-row flex items-baseline justify-between gap-4 px-2 py-3",
                    sweepIndex === i && "mo-sweep",
                    stage(i + 3),
                  )}
                >
                  <span className="text-fg">{row.title}</span>
                  <kbd className="shrink-0 rounded-md border border-border bg-bg px-2 py-0.5 font-mono text-xs text-muted">
                    {row.key}
                  </kbd>
                </li>
              ))}
            </ul>
          </Frame>
        </div>
      </Reveal>
    </section>
  );
}
