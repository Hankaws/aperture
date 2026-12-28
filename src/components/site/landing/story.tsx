import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Reveal } from "./reveal";
import { useInView } from "./use-in-view";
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

export function AskStory() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { threshold: 0.25 });
  const reduced = usePrefersReducedMotion();
  const [step, setStep] = useState(reduced ? 5 : 0);
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (reduced) {
      setStep(5);
      setLive(false);
      return;
    }
    if (!inView) return;
    setLive(true);
    const timers: number[] = [];
    [120, 340, 620, 860, 1100].forEach((ms, i) => {
      timers.push(window.setTimeout(() => setStep(i + 1), ms));
    });
    timers.push(window.setTimeout(() => setLive(false), 1650));
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [inView, reduced]);

  const stage = (at: number) => cn("mo-stage", step < at && "mo-stage-hidden");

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

export function ChecksStory() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { threshold: 0.25 });
  const reduced = usePrefersReducedMotion();
  const [rows, setRows] = useState<RowState[]>(() =>
    reduced
      ? ["ok", "ok", "ok", "fail", "skipped", "skipped"]
      : ["waiting", "waiting", "waiting", "waiting", "waiting", "waiting"],
  );
  const [footerShown, setFooterShown] = useState(reduced);
  const [alertOn, setAlertOn] = useState(false);

  useEffect(() => {
    if (reduced) {
      setRows(["ok", "ok", "ok", "fail", "skipped", "skipped"]);
      setFooterShown(true);
      setAlertOn(false);
      return;
    }
    if (!inView) return;
    const timers: number[] = [];
    const setRow = (index: number, state: RowState) =>
      setRows((prev) => prev.map((v, i) => (i === index ? state : v)));

    for (let i = 0; i <= 3; i++) {
      const start = 180 + i * 320;
      timers.push(window.setTimeout(() => setRow(i, "running"), start));
      timers.push(
        window.setTimeout(() => {
          setRow(i, i === 3 ? "fail" : "ok");
          if (i === 3) {
            setRow(4, "skipped");
            setRow(5, "skipped");
          }
        }, start + 180),
      );
    }
    timers.push(
      window.setTimeout(() => {
        setFooterShown(true);
        setAlertOn(true);
      }, 1520),
    );
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [inView, reduced]);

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
                !footerShown && "mo-stage-hidden",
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

export function Vision() {
  const ref = useRef<HTMLOListElement>(null);
  const inView = useInView(ref, { threshold: 0.2 });
  const reduced = usePrefersReducedMotion();
  const [progress, setProgress] = useState(reduced ? 1 : 0);

  useEffect(() => {
    if (reduced) {
      setProgress(1);
      return;
    }
    if (!inView) return;
    let frame = 0;
    const duration = 1450;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 3;
      setProgress(eased);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [inView, reduced]);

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
