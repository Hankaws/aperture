import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { EXAMPLE, AGENT_STOPS } from "@/lib/mcp-server/example";
import { MascotAvatar } from "@/components/bot/mascot";
import { mascotFor } from "@/lib/bot/mascot";
import { summary as benchSummary } from "@/lib/bench/results.json";
import { unseenMisses } from "@/lib/bench/hero-copy";
import type { BenchSummary } from "@/lib/bench/run";
import { cn } from "@/lib/utils";
import { Reveal } from "./reveal";
import { useInView } from "./use-in-view";
import { reachedSteps, usePreviewLoop } from "./use-preview-loop";
import { usePrefersReducedMotion } from "./use-reduced-motion";

const AGENT_AT = [0, 480, 960, 1440, 1920, 2400] as const;

const TONE: Record<string, string> = { "✓": "text-ok", "✗": "text-danger", "–": "text-subtle" };

/** The rows of a real check_change answer, the one /agents shows and a test keeps word for word. */
const ANSWER = EXAMPLE.answer
  .split("\n")
  .filter((line) => /^[✓✗–] /.test(line))
  .map((line) => ({ mark: line[0]!, text: line.slice(2) }));

export function AgentsStory() {
  const reduced = usePrefersReducedMotion();
  const gridRef = useRef<HTMLDivElement>(null);
  const loop = usePreviewLoop(gridRef, reduced, 2400, AGENT_AT, 3500, 600);
  const beat = {
    phase: reduced ? 5 : loop.resetting ? -1 : reachedSteps(loop, AGENT_AT) - 1,
  };
  const held = EXAMPLE.answer.split("\n")[0] ?? "";
  const reason =
    ANSWER.find((row) => row.mark === "✗")
      ?.text.split(":")
      .pop()
      ?.trim() ?? "";
  const lines = EXAMPLE.answer
    .split("\n")
    .map((line) => line.match(/^\s*(>)?\s*(\d+)\s\| ?(.*)$/))
    .filter((hit) => hit?.[3]?.trim())
    .map((hit) => ({ hot: Boolean(hit?.[1]), n: hit?.[2] ?? "", text: hit?.[3] ?? "" }));
  const shown = (step: number) => (beat.phase >= step ? "mo-agent-lit" : "");
  return (
    <section id="agents" className="mt-16 border-t border-border">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-5 sm:py-28">
        <Reveal>
          <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-4">
            <h2 className="max-w-xl text-[clamp(2.6rem,5vw,4.25rem)] leading-[0.95] font-medium tracking-[-0.03em] text-balance">
              Your agent can ask too.
            </h2>
            <Link
              to="/bot"
              search={{ tab: "agents" }}
              className="shrink-0 text-sm text-fg sm:text-base"
            >
              Connect an agent →
            </Link>
          </div>
          <p className="mt-5 max-w-md text-base leading-7 text-muted sm:text-lg">
            Claude Code, your editor, or Grok Bot gets the same checks before it changes a file.
          </p>
        </Reveal>
        <div ref={gridRef} className="mt-12 grid items-stretch gap-4 lg:grid-cols-3">
          <Reveal card sheen delay={80} className="flex">
            <article className="flex w-full flex-col overflow-hidden rounded-3xl bg-surface p-6 sm:p-7">
              <h3 className="min-h-14 text-[1.65rem] leading-tight font-medium tracking-tight">
                It asks before it writes
              </h3>
              <p className="mt-3 min-h-12 text-[15px] leading-6 text-muted">
                The agent calls check_change. The answer is the same list the editor shows.
              </p>
              <div className="mo-preview-enter mo-parallax mo-parallax-combined mt-8 flex h-72 flex-col overflow-hidden rounded-2xl border border-border bg-bg">
                <p className="flex items-center gap-2 border-b border-border px-4 py-3 text-sm">
                  <MascotAvatar mascot={mascotFor("lens")} size={22} label="" />
                  <span className="font-medium">Agent</span>
                  <span className="editor-caret ml-auto inline-block h-4 w-px bg-current" />
                </p>
                <ul className="flex flex-1 flex-col justify-center px-3">
                  {ANSWER.map((row, i) => {
                    const on = beat.phase >= i;
                    return (
                      <li
                        key={row.text}
                        className={cn(
                          "mo-agent-row flex items-center gap-2.5 px-1 py-2 text-sm",
                          row.mark === "✗" && on ? "rounded-lg bg-danger/10" : "",
                          beat.phase === i && "mo-scan-active",
                        )}
                      >
                        <span
                          className={cn(
                            "mo-agent-mark inline-block w-4 text-center",
                            on && "mo-agent-mark-on",
                            TONE[row.mark] ?? "text-muted",
                          )}
                        >
                          {row.mark}
                        </span>
                        <span className={`truncate ${row.mark === "✗" ? "text-fg" : "text-muted"}`}>
                          {row.text.split(":")[0]}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </article>
          </Reveal>
          <Reveal card sheen delay={170} className="flex">
            <article className="flex w-full flex-col overflow-hidden rounded-3xl bg-surface p-6 sm:p-7">
              <h3 className="min-h-14 text-[1.65rem] leading-tight font-medium tracking-tight">
                A red check names the line
              </h3>
              <p className="mt-3 min-h-12 text-[15px] leading-6 text-muted">
                The type error comes back on the call, so the agent can fix that line.
              </p>
              <div className="mo-preview-enter mo-parallax mo-parallax-combined mt-8 flex h-72 flex-col overflow-hidden rounded-2xl border border-border bg-bg">
                <p className="border-b border-border px-4 py-3 font-mono text-xs text-subtle">
                  src/cart.ts
                </p>
                <div className="flex flex-1 flex-col justify-center font-mono text-xs leading-6">
                  {lines.map((line) => {
                    const hot = line.hot && beat.phase >= 2;
                    return (
                      <p
                        key={line.n}
                        className={`grid grid-cols-[2rem_minmax(0,1fr)] gap-2 px-4 transition-colors duration-700 ease-in-out ${hot ? "bg-danger/15 text-fg" : "text-muted"}`}
                      >
                        <span className={`text-right ${hot ? "text-danger" : "text-subtle"}`}>
                          {line.n}
                        </span>
                        <span className="min-w-0 truncate">{line.text.trim()}</span>
                      </p>
                    );
                  })}
                </div>
                <p
                  className={cn(
                    "mo-agent-detail border-t border-border px-4 py-3 text-sm text-danger",
                    shown(3),
                  )}
                >
                  {reason}
                </p>
              </div>
            </article>
          </Reveal>
          <Reveal card sheen delay={260} className="flex">
            <article className="flex w-full flex-col overflow-hidden rounded-3xl bg-surface p-6 sm:p-7">
              <h3 className="min-h-14 text-[1.65rem] leading-tight font-medium tracking-tight">
                It is told not to apply
              </h3>
              <p className="mt-3 min-h-12 text-[15px] leading-6 text-muted">
                While a check is red, the answer says to stop and call again after the line is
                fixed.
              </p>
              <div className="mo-preview-enter mo-parallax mo-parallax-combined mt-8 flex h-72 flex-col rounded-2xl bg-elevated p-4">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <MascotAvatar mascot={mascotFor("iris")} size={22} label="" />
                  check_change
                </p>
                <p className="mt-3 text-sm leading-6">{held}</p>
                <p className="mt-auto flex items-center gap-3 pt-4 text-sm">
                  <span
                    className={cn(
                      "mo-agent-action inline-flex h-8 items-center rounded-full bg-fg px-3.5 text-xs font-medium text-bg",
                      shown(4),
                    )}
                  >
                    Call again
                  </span>
                  <span className="text-muted">Not applied</span>
                </p>
              </div>
            </article>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

function useCount(target: number, active: boolean, delayMs: number, reduced: boolean) {
  const [n, setN] = useState(reduced ? target : 0);
  const [done, setDone] = useState(reduced);

  useEffect(() => {
    if (reduced) {
      setN(target);
      setDone(true);
      return;
    }
    if (!active) return;

    let frame = 0;
    const timer = window.setTimeout(() => {
      if (target === 0) {
        setN(0);
        setDone(true);
        return;
      }
      const start = performance.now();
      const duration = 920;
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        setN(Math.round((1 - (1 - t) ** 3) * target));
        if (t < 1) {
          frame = requestAnimationFrame(tick);
        } else {
          setN(target);
          setDone(true);
        }
      };
      frame = requestAnimationFrame(tick);
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [target, active, delayMs, reduced]);

  return { n: reduced ? target : n, done };
}

function Stat({
  kicker,
  value,
  rest,
  note,
  index,
  active,
}: {
  kicker: string;
  value: number;
  rest?: string;
  note: string;
  index: number;
  active: boolean;
}) {
  const reduced = usePrefersReducedMotion();
  const { n, done } = useCount(value, active, 180 + index * 75, reduced);
  return (
    <Reveal card sheen delay={40 + index * 45} className="flex">
      <article className="flex min-h-64 w-full flex-col rounded-3xl bg-surface p-6 sm:p-7">
        <p className="text-sm text-muted">{kicker}</p>
        <p className="mt-8 text-5xl font-medium tracking-tight tabular-nums">
          <span className="sr-only">
            {value}
            {rest}
          </span>
          <span aria-hidden="true" className={cn("mo-count", done && !reduced && "mo-count-pulse")}>
            {n}
            {rest}
          </span>
        </p>
        <p className="mt-3 text-sm leading-6 text-muted">{note}</p>
      </article>
    </Reveal>
  );
}

export function AgentCheckStory() {
  const gridRef = useRef<HTMLDivElement>(null);
  const gridInView = useInView(gridRef, { threshold: 0.14 });
  const bench = benchSummary as BenchSummary;
  const total = bench.bad + bench.good;
  const unseen = unseenMisses(bench);
  // Seven runs of the listed example, tests off: 291–433 ms. 500 is the ceiling, not a median.
  const exampleMs = 500;
  // Seven runs of one renamed line in a file of 10,000 lines: 1.8–4.1 ms. 5 is the ceiling.
  const longFileMs = 5;
  return (
    <section id="agent-check" className="border-t border-border">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-5 sm:py-28">
        <Reveal>
          <h2 className="max-w-xl text-[clamp(2.6rem,5vw,4.25rem)] leading-[0.95] font-medium tracking-[-0.03em] text-balance">
            Every pull request, checked.
          </h2>
          <p className="mt-5 max-w-lg text-base leading-7 text-muted sm:text-lg">
            A second program, with no model in it. A model review waits. This check does not.
          </p>
        </Reveal>
        <div ref={gridRef} className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <Stat
            kicker="Model calls in the check"
            value={0}
            note="It does not wait on a model. The answer is the same every time."
            index={0}
            active={gridInView}
          />
          <Stat
            kicker="The listed example, tests off"
            value={exampleMs}
            rest=" ms"
            note="Parse, imports, types and safety, under that. With its tests, about a second. Not a time for every repository."
            index={1}
            active={gridInView}
          />
          <Stat
            kicker="One line in 10,000"
            value={longFileMs}
            rest=" ms"
            note="How long that diff took, seven times, on this machine. Not a time for every file."
            index={2}
            active={gridInView}
          />
          <Stat
            kicker="A check can see"
            value={bench.caughtCatchable}
            rest={` of ${bench.catchable}`}
            note={`Stopped, in a listed set of ${total} staged edits.`}
            index={3}
            active={gridInView}
          />
          <Stat
            kicker="Before any test runs"
            value={AGENT_STOPS}
            note="Bad edits stopped without running the project."
            index={4}
            active={gridInView}
          />
          <Stat
            kicker="Correct edits flagged"
            value={bench.falseAlarms}
            rest={` of ${bench.good}`}
            note={
              bench.falseAlarms === 1
                ? "A clear edit the check still marked."
                : "Clear edits the check still marked."
            }
            index={5}
            active={gridInView}
          />
          <Stat
            kicker="No test covers them"
            value={unseen}
            note="Changes that got through. A check cannot see them."
            index={6}
            active={gridInView}
          />
        </div>
        <Reveal delay={120}>
          <p className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <Link to="/bot" search={{ tab: "check" }} className="text-fg">
              Add one step to GitHub Actions →
            </Link>
            <Link to="/benchmark" className="text-muted hover:text-fg">
              See the {total} edits →
            </Link>
          </p>
        </Reveal>
      </div>
    </section>
  );
}
