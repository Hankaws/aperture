import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Reveal } from "./reveal";
import { hiddenStageClass, loopTimeline, usePreviewLoop } from "./use-preview-loop";

const ease = (t: number) => 1 - (1 - t) ** 3;
import { usePrefersReducedMotion } from "./use-reduced-motion";

export function Frame({
  title,
  children,
  className,
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("overflow-hidden rounded-2xl border border-border bg-bg", className)}>
      <div className="mo-plan-head flex h-10 items-center gap-2 border-b border-border bg-elevated px-4">
        <span className="size-2 rounded-full bg-border" />
        <span className="size-2 rounded-full bg-border" />
        <span className="size-2 rounded-full bg-border" />
        <span className="ml-2 font-mono text-xs text-subtle">{title}</span>
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

const PLAN_LINES = ["Read the file", "Show what would change", "Wait for you"] as const;

const PLAN_AT = [120, 340, 620, 860, 1100] as const;
const PLAN_PLAY_MS = 1650;

export function AskStory() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();
  const loop = usePreviewLoop(ref, reduced, PLAN_PLAY_MS);
  const at = reduced ? PLAN_PLAY_MS : loopTimeline(loop, PLAN_PLAY_MS);
  const step = reduced ? 5 : PLAN_AT.filter((ms) => at >= ms).length;
  const live = !reduced && loop.started && !loop.resetting && loop.playMs < PLAN_PLAY_MS;
  const hidden = hiddenStageClass(loop);

  const stage = (n: number) => cn("mo-stage", step < n && hidden);

  return (
    <section id="how" className="mt-16 px-4 sm:px-5">
      <Reveal
        card
        sheen
        className="mx-auto grid max-w-6xl items-center gap-10 rounded-3xl bg-surface p-6 sm:p-10 lg:grid-cols-2 lg:gap-12"
      >
        <div>
          <p className="mb-4 text-xs font-medium tracking-[0.16em] text-subtle uppercase">Plan</p>
          <h2 className="max-w-md text-[clamp(2.6rem,5vw,4.25rem)] leading-[0.95] font-medium tracking-[-0.03em] text-balance">
            It shows a plan. Then it waits.
          </h2>
          <p className="mt-5 max-w-sm text-lg text-muted">Your files do not change.</p>
        </div>
        <div ref={ref}>
          <Frame title="Plan" className={live ? "mo-plan-live" : undefined}>
            <p className={cn("text-sm text-subtle", stage(1))}>You asked</p>
            <p className={cn("mt-1 min-h-7 text-lg text-fg", stage(1))}>Fix the page size.</p>
            <ol className="mt-6 space-y-3 border-t border-border pt-5">
              {PLAN_LINES.map((line, i) => {
                const on = step >= i + 2;
                return (
                  <li key={line} className={cn("flex items-center gap-3", stage(i + 2))}>
                    <span className={cn("size-1.5 rounded-full", on ? "bg-fg" : "bg-border")} />
                    <span className={on ? "text-fg" : "text-subtle"}>{line}</span>
                  </li>
                );
              })}
            </ol>
            <div className={cn("mt-6 flex items-center justify-between", stage(5))}>
              <span className="text-sm text-subtle">Nothing written</span>
              <span className="rounded-full border border-border px-3 py-1.5 text-sm text-subtle">
                Apply
              </span>
            </div>
          </Frame>
        </div>
      </Reveal>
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

type RowState = "waiting" | "running" | "ok" | "fail" | "skipped";

const CHECKS_PLAY_MS = 1700;

function checksAt(at: number) {
  const rows: RowState[] = ["waiting", "waiting", "waiting", "waiting", "waiting", "waiting"];
  for (let i = 0; i <= 3; i++) {
    const start = 180 + i * 320;
    if (at >= start) rows[i] = "running";
    if (at >= start + 180) {
      rows[i] = i === 3 ? "fail" : "ok";
      if (i === 3) {
        rows[4] = "skipped";
        rows[5] = "skipped";
      }
    }
  }
  return { rows, footerShown: at >= 1520 };
}

export function ChecksStory() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();
  const loop = usePreviewLoop(ref, reduced, CHECKS_PLAY_MS);
  const at = reduced ? CHECKS_PLAY_MS : loopTimeline(loop, CHECKS_PLAY_MS);
  const { rows, footerShown } = reduced
    ? { rows: ["ok", "ok", "ok", "fail", "skipped", "skipped"] as RowState[], footerShown: true }
    : checksAt(at);
  const alertOn = footerShown && !loop.resetting && !reduced;

  return (
    <section id="checks" className="mt-4 px-4 sm:px-5">
      <Reveal
        card
        sheen
        className="mx-auto grid max-w-6xl items-center gap-10 rounded-3xl bg-surface p-6 sm:p-10 lg:grid-cols-2 lg:gap-12"
      >
        <div>
          <p className="mb-4 text-xs font-medium tracking-[0.16em] text-subtle uppercase">Checks</p>
          <h2 className="max-w-md text-[clamp(2.6rem,5vw,4.25rem)] leading-[0.95] font-medium tracking-[-0.03em] text-balance">
            One failed check. Nothing is saved.
          </h2>
          <p className="mt-5 max-w-sm text-lg text-muted">
            The change stays on screen until you decide.
          </p>
        </div>
        <div ref={ref}>
          <Frame title="Checks">
            <ul className="divide-y divide-border">
              {CHECKS.map(([name, detail], i) => {
                const state = rows[i] ?? "waiting";
                const failed = state === "fail";
                const ok = state === "ok";
                const running = state === "running";
                return (
                  <li
                    key={name}
                    className={cn(
                      "mo-stage mo-row flex items-baseline justify-between gap-4 px-2 py-3",
                      failed && "mo-check-fail",
                    )}
                  >
                    <span
                      className={failed ? "text-danger" : ok || running ? "text-fg" : "text-subtle"}
                    >
                      {name}
                    </span>
                    <span
                      className={cn(
                        "text-sm transition-colors duration-300",
                        failed ? "text-danger" : ok ? "text-ok" : "text-subtle",
                      )}
                    >
                      {running ? "Checking" : failed || ok ? detail : "Not yet"}
                    </span>
                  </li>
                );
              })}
            </ul>
            <div
              className={cn(
                "mo-stage mt-4 flex items-center justify-between border-t border-border pt-4",
                !footerShown && hiddenStageClass(loop),
              )}
            >
              <span className={cn("mo-apply-off text-sm text-danger", alertOn && "mo-alert")}>
                Apply is off
              </span>
              <span className="rounded-full bg-elevated px-3 py-1.5 text-sm text-subtle">
                Apply
              </span>
            </div>
          </Frame>
        </div>
      </Reveal>
    </section>
  );
}

const VISION = [
  ["Propose", "The model stages a change. The file stays."],
  ["Check", "Six checks run on that change."],
  ["Decide", "You press Apply. A red check does not."],
  ["Remember", "A miss is listed, and can become a lesson."],
] as const;

const VISION_PLAY_MS = 1450;

export function Vision() {
  const ref = useRef<HTMLOListElement>(null);
  const reduced = usePrefersReducedMotion();
  const loop = usePreviewLoop(ref, reduced, VISION_PLAY_MS);
  const t = Math.min(1, loop.playMs / VISION_PLAY_MS);
  const progress = loop.resetting ? 1 - ease(loop.resetT) : 1 - (1 - t) ** 3;

  const draw = reduced ? 1 : progress;

  return (
    <section className="mt-4 px-4 sm:px-5" aria-label="Vision">
      <Reveal card sheen className="mx-auto max-w-6xl rounded-3xl bg-surface p-6 sm:p-10">
        <p className="mb-4 text-xs font-medium tracking-[0.16em] text-subtle uppercase">
          How it works
        </p>
        <h2 className="max-w-3xl text-[clamp(2.6rem,5vw,4.25rem)] leading-[0.95] font-medium tracking-[-0.03em] text-balance">
          The model proposes. You decide.
        </h2>
        <p className="mt-5 max-w-md text-lg text-muted">The checks stand between the two.</p>
        <ol ref={ref} className="relative mt-12 grid gap-10 md:grid-cols-4 md:gap-6">
          <span
            className="absolute top-0 bottom-0 left-[7px] w-px bg-border md:hidden"
            aria-hidden
          />
          <span
            className="absolute top-0 bottom-0 left-[7px] w-px origin-top bg-fg md:hidden"
            style={{ transform: `scaleY(${draw})` }}
            aria-hidden
          />
          <span
            className="absolute top-[7px] right-0 left-0 hidden h-px bg-border md:block"
            aria-hidden
          />
          <span
            className="absolute top-[7px] right-0 left-0 hidden h-px origin-left bg-fg md:block"
            style={{ transform: `scaleX(${draw})` }}
            aria-hidden
          />
          {VISION.map(([title, body], i) => {
            const on = reduced || draw >= 0.06 + i * 0.27;
            return (
              <li key={title} className="relative md:pt-8">
                <span
                  className={cn(
                    "absolute top-1 left-0 size-3.5 rounded-full border transition-all duration-300 md:top-0",
                    on
                      ? "border-fg bg-fg shadow-[0_0_0_4px_color-mix(in_oklch,var(--color-fg)_10%,transparent)]"
                      : "border-border bg-bg",
                  )}
                />
                <div className="pl-8 md:pl-0">
                  <p className="font-mono text-xs text-subtle">0{i + 1}</p>
                  <h3
                    className={cn(
                      "mt-2 text-xl transition-colors duration-300",
                      on ? "text-fg" : "text-subtle",
                    )}
                  >
                    {title}
                  </h3>
                  <p className="mt-2 max-w-[16rem] text-sm leading-relaxed text-muted">{body}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </Reveal>
    </section>
  );
}
