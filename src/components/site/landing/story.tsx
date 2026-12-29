import { useRef, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Reveal } from "./reveal";
import { reachedSteps, usePreviewLoop } from "./use-preview-loop";
import { usePrefersReducedMotion } from "./use-reduced-motion";

export function Frame({
  title,
  children,
  className,
  progress,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  progress?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "mo-frame mo-parallax overflow-hidden rounded-2xl border border-border bg-bg",
        className,
      )}
    >
      {progress}
      <div className="mo-plan-head flex h-10 items-center gap-2 border-b border-border bg-elevated px-4">
        <span className="size-2 rounded-full bg-border" />
        <span className="size-2 rounded-full bg-border" />
        <span className="size-2 rounded-full bg-border" />
        <span className="ml-2 font-mono text-xs text-muted">{title}</span>
      </div>
      <div className="p-5">{children}</div>
      <span className="mo-spotlight mo-spotlight-frame" aria-hidden="true" />
    </div>
  );
}

const PLAN_LINES = ["Read the file", "Show what would change", "Wait for you"] as const;
const PLAN_AT = [180, 520, 860, 1200] as const;
const PLAN_PLAY_MS = 1400;

export function AskStory() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();
  const loop = usePreviewLoop(ref, reduced, PLAN_PLAY_MS, PLAN_AT, 3000, 600);
  const step = reduced ? 4 : loop.resetting ? 0 : reachedSteps(loop, PLAN_AT);
  const active = !reduced && step < 4 ? step - 1 : -1;
  const finished = step === 4;

  return (
    <section id="how" className="mt-16">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-5">
        <Reveal
          card
          sheen
          className="grid w-full items-center gap-10 rounded-3xl bg-surface p-6 sm:p-10 lg:grid-cols-2 lg:gap-12"
        >
          <div>
            <p className="mb-4 text-xs font-medium tracking-[0.16em] text-subtle uppercase">Plan</p>
            <h2 className="max-w-md text-[clamp(2.6rem,5vw,4.25rem)] leading-[0.95] font-medium tracking-[-0.03em] text-balance">
              It shows a plan. Then it waits.
            </h2>
            <p className="mt-5 max-w-sm text-lg text-muted">Your files do not change.</p>
          </div>
          <div ref={ref} className="mo-preview-enter">
            <Frame title="Plan" className={step > 0 && !finished ? "mo-plan-live" : undefined}>
              <p className="text-sm text-muted">You asked</p>
              <p className="mt-1 min-h-7 text-lg text-fg">Fix the page size.</p>
              <ol className="mt-6 space-y-3 border-t border-border pt-5">
                {PLAN_LINES.map((line, i) => (
                  <li
                    key={line}
                    className={cn(
                      "mo-scan -mx-2 flex items-center gap-3 px-2",
                      active === i && "mo-scan-active",
                    )}
                  >
                    <span
                      className={cn(
                        "mo-plan-dot size-1.5 rounded-full",
                        step > i && "mo-plan-dot-on",
                      )}
                      aria-hidden="true"
                    />
                    <span className={step > i ? "text-fg" : "text-muted"}>{line}</span>
                  </li>
                ))}
              </ol>
              <div className="mt-6 flex items-center justify-between">
                <span className={cn("text-sm", finished ? "text-fg" : "text-muted")}>
                  Nothing written
                </span>
                <span
                  className={cn(
                    "mo-apply rounded-full border border-border px-3 py-1.5 text-sm",
                    finished ? "mo-apply-ready text-fg" : "text-muted",
                  )}
                >
                  Apply
                </span>
              </div>
            </Frame>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

const CHECKS = [
  ["The file", "It still parses"],
  ["The imports", "Every file exists"],
  ["The types", "No new errors"],
  ["The page", "It is blank"],
  ["The tests", "They pass"],
  ["The secrets", "None in the code"],
] as const;

type RowState = "waiting" | "running" | "ok" | "fail";

const CHECKS_AT = [120, 420, 720, 1020, 1360] as const;
const CHECKS_PLAY_MS = 1360;
const CHECKS_PROGRESS = [0, 0.12, 0.36, 0.6, 0.82, 1] as const;

export function ChecksStory() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();
  const loop = usePreviewLoop(ref, reduced, CHECKS_PLAY_MS, CHECKS_AT, 3000, 700);
  const step = reduced ? 5 : loop.resetting ? 0 : reachedSteps(loop, CHECKS_AT);
  const failedPass = step === 5;
  const alertOn = failedPass && !reduced;

  const rowState = (i: number): RowState => {
    if (i > 3) return "waiting";
    if (step > i + 1) return i === 3 ? "fail" : "ok";
    if (step === i + 1) return "running";
    return "waiting";
  };

  return (
    <section id="checks" className="mt-4">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-5">
        <Reveal
          card
          sheen
          className="grid w-full items-center gap-10 rounded-3xl bg-surface p-6 sm:p-10 lg:grid-cols-2 lg:gap-12"
        >
          <div>
            <p className="mb-4 text-xs font-medium tracking-[0.16em] text-subtle uppercase">
              Checks
            </p>
            <h2 className="max-w-md text-[clamp(2.6rem,5vw,4.25rem)] leading-[0.95] font-medium tracking-[-0.03em] text-balance">
              One failed check. Nothing is saved.
            </h2>
            <p className="mt-5 max-w-sm text-lg text-muted">
              The change stays on screen until you decide.
            </p>
          </div>
          <div ref={ref} className="mo-preview-enter">
            <Frame
              title="Checks"
              progress={
                <span
                  className="mo-check-progress"
                  data-state={loop.resetting ? "reset" : failedPass ? "fail" : "scan"}
                  aria-hidden="true"
                >
                  <span style={{ "--mo-progress": CHECKS_PROGRESS[step] ?? 0 } as CSSProperties} />
                </span>
              }
            >
              <ul className="divide-y divide-border">
                {CHECKS.map(([name, detail], i) => {
                  const state = rowState(i);
                  const failed = state === "fail";
                  const ok = state === "ok";
                  const running = state === "running";
                  return (
                    <li
                      key={name}
                      className={cn(
                        "mo-scan mo-row flex items-baseline justify-between gap-4 px-2 py-3",
                        running && "mo-scan-active",
                        failed && "mo-check-fail",
                      )}
                    >
                      <span
                        className={
                          failed ? "text-danger" : ok || running ? "text-fg" : "text-muted"
                        }
                      >
                        {name}
                      </span>
                      <span
                        className="mo-check-badge text-sm"
                        data-state={loop.resetting ? "reset" : state}
                      >
                        <span
                          key={state}
                          className={cn(
                            "mo-check-value",
                            ok ? "inline-flex items-center gap-1.5" : "inline-block",
                          )}
                        >
                          {ok && (
                            <svg
                              className="mo-check-tick size-3.5 shrink-0"
                              viewBox="0 0 16 16"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="m3.5 8.5 3 3 6-7" />
                            </svg>
                          )}
                          {running ? "Checking…" : failed || ok ? detail : "Not yet"}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-4 flex items-center justify-between border-t border-border pt-4">
                <span className={cn("mo-apply-off text-sm text-danger", alertOn && "mo-alert")}>
                  Apply is off
                </span>
                <span className="rounded-full bg-elevated px-3 py-1.5 text-sm text-muted">
                  Apply
                </span>
              </div>
            </Frame>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

const VISION = [
  ["Propose", "The model stages a change. The file stays."],
  ["Check", "Six checks run on that change."],
  ["Decide", "You press Apply. A red check does not."],
  ["Remember", "A miss is listed, and can become a lesson."],
] as const;

const VISION_AT = [160, 760, 1360, 1960] as const;
const VISION_PLAY_MS = 2100;

export function Vision() {
  const ref = useRef<HTMLOListElement>(null);
  const reduced = usePrefersReducedMotion();
  const loop = usePreviewLoop(ref, reduced, VISION_PLAY_MS, VISION_AT, 3000, 600);
  const step = reduced ? 4 : loop.resetting ? 0 : reachedSteps(loop, VISION_AT);
  const travelling = !reduced && step > 0 && loop.playMs < VISION_PLAY_MS;

  return (
    <section className="mt-4" aria-label="Vision">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-5">
        <Reveal card sheen className="w-full rounded-3xl bg-surface p-6 sm:p-10">
          <p className="mb-4 text-xs font-medium tracking-[0.16em] text-subtle uppercase">
            How it works
          </p>
          <h2 className="max-w-3xl text-[clamp(2.6rem,5vw,4.25rem)] leading-[0.95] font-medium tracking-[-0.03em] text-balance">
            The model proposes. You decide.
          </h2>
          <p className="mt-5 max-w-md text-lg text-muted">The checks stand between the two.</p>
          <ol
            ref={ref}
            className="mo-vision mo-preview-enter relative mt-12 grid gap-10 md:grid-cols-4 md:gap-6"
          >
            <span className="mo-vision-track" aria-hidden="true">
              {travelling && <span className="mo-vision-pulse" />}
            </span>
            {VISION.map(([title, body], i) => {
              const on = step > i;
              return (
                <li
                  key={title}
                  className={cn("mo-vision-step relative md:pt-8", on && "mo-vision-on")}
                >
                  <span className="mo-vision-dot absolute top-1 left-0 size-3.5 rounded-full border md:top-0" />
                  <div className="pl-8 md:pl-0">
                    <p className="mo-vision-number font-mono text-xs">0{i + 1}</p>
                    <h3 className="mo-vision-title mt-2 text-xl">{title}</h3>
                    <p className="mt-2 max-w-[16rem] text-sm leading-relaxed text-muted">{body}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </Reveal>
      </div>
    </section>
  );
}
