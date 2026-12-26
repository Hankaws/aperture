import { Link } from "@tanstack/react-router";
import { EXAMPLE } from "@/lib/mcp-server/example";
import { ACTION_USES, RUN_EXAMPLE } from "../../../../packages/agent-check/src/run-example.ts";
import { Frame } from "./story";
import { useClock } from "./use-clock";
import { usePrefersReducedMotion } from "./use-reduced-motion";

const TONE: Record<string, string> = { "✓": "text-ok", "✗": "text-danger", "–": "text-subtle" };

/** The rows of a real check_change answer, the one /agents shows and a test keeps word for word. */
const ANSWER = EXAMPLE.answer
  .split("\n")
  .filter((line) => /^[✓✗–] /.test(line))
  .map((line) => ({ mark: line[0]!, text: line.slice(2) }));

function Row({ mark, text }: { mark: string; text: string }) {
  return (
    <li className="flex gap-3 py-2.5 text-sm [overflow-wrap:anywhere]">
      <span className={TONE[mark] ?? "text-subtle"}>{mark}</span>
      <span className={mark === "✗" ? "text-fg" : "text-muted"}>{text}</span>
    </li>
  );
}

function AgentMark() {
  return (
    <div
      className="agent-mark pointer-events-none absolute -top-4 -right-1 size-32 sm:-top-6 sm:-right-6 sm:size-64"
      aria-hidden
    >
      <svg
        viewBox="0 0 32 32"
        className="size-full text-fg drop-shadow-[0_18px_30px_rgba(0,0,0,0.35)]"
      >
        <defs>
          <mask id="agent-aperture">
            <rect width="32" height="32" fill="white" />
            <g className="agent-eyes">
              <rect
                className="agent-eye"
                x="11.2"
                y="8"
                width="2.5"
                height="5.4"
                rx="1.25"
                fill="black"
              />
              <rect
                className="agent-eye agent-eye-r"
                x="18.3"
                y="8"
                width="2.5"
                height="5.4"
                rx="1.25"
                fill="black"
              />
            </g>
            <polygon
              className="agent-iris"
              fill="black"
              points="16,15.6 19.4,17.5 19.4,21.2 16,23.1 12.6,21.2 12.6,17.5"
            />
          </mask>
        </defs>
        <polygon
          fill="currentColor"
          mask="url(#agent-aperture)"
          points="16,4 26.39,10 26.39,22 16,28 5.61,22 5.61,10"
        />
      </svg>
    </div>
  );
}

export function AgentsStory() {
  // overflow-x-clip: the agent mark bleeds past its card by design, not past the screen.
  return (
    <section id="agents" className="overflow-x-clip border-t border-border">
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:px-5 sm:py-28 lg:grid-cols-2">
        <div className="relative">
          <div className="rounded-[28px] border border-border bg-surface px-6 py-8 pr-28 sm:min-h-72 sm:px-8 sm:py-10 sm:pr-44">
            <h2 className="max-w-[12rem] text-[clamp(1.7rem,3vw,2.4rem)] leading-[1.05] font-medium tracking-[-0.03em] text-balance sm:max-w-[14rem]">
              Your agent can ask too.
            </h2>
            <p className="mt-4 max-w-[13rem] text-sm leading-relaxed text-muted sm:max-w-[15rem] sm:text-base">
              Claude Code, Cursor or Grok Bot gets the same checks before it changes a file.
            </p>
            <Link
              to="/bot"
              search={{ tab: "agents" }}
              className="mt-6 inline-flex min-h-6 items-center text-sm text-fg sm:text-base"
            >
              Connect an agent →
            </Link>
          </div>
          <AgentMark />
        </div>
        <Frame title="check_change">
          <ul className="divide-y divide-border">
            {ANSWER.map((row) => (
              <Row key={row.text} {...row} />
            ))}
          </ul>
        </Frame>
      </div>
    </section>
  );
}

export function AgentCheckStory() {
  return (
    <section id="agent-check" className="border-t border-border">
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:px-5 sm:py-28 lg:grid-cols-2">
        <div>
          <h2 className="max-w-md text-[clamp(2.6rem,5vw,4.25rem)] leading-[0.95] font-medium tracking-[-0.03em] text-balance">
            Every pull request, checked.
          </h2>
          <p className="mt-5 max-w-sm text-lg text-muted">
            Aperture Agent Check runs them in GitHub Actions, on your runner, on its own or through
            Aperture Bot. A red check marks the line.
          </p>
          <Link to="/bot" search={{ tab: "check" }} className="mt-8 inline-block text-lg text-fg">
            Add it to a repository →
          </Link>
        </div>
        <MarkedLine />
      </div>
    </section>
  );
}

/** The line the action marks, not a second copy of the check list above it. */
function MarkedLine() {
  const reduced = usePrefersReducedMotion();
  const phase = useClock(5, 1200, reduced);
  const cart = RUN_EXAMPLE.base["src/cart.ts"] ?? "";
  const lines = [10, 11].map((n) => ({ n, text: cart.split("\n")[n - 1] ?? "" }));
  const types = RUN_EXAMPLE.rows.find((row) => row.label === "Types");
  const steps = [
    "A pull request opens",
    "It runs on your runner",
    "The red mark lands on the line",
  ];
  return (
    <Frame title="src/cart.ts">
      <p className="font-mono text-xs text-subtle [overflow-wrap:anywhere]">
        - uses: {ACTION_USES}
      </p>
      <ol className="mt-4 space-y-2">
        {steps.map((step, i) => {
          const on = phase > i;
          return (
            <li key={step} className="flex items-center gap-3 text-sm">
              <span
                className={`size-1.5 rounded-full transition-colors duration-300 ${on ? "bg-fg" : "bg-border"}`}
              />
              <span className={on ? "text-fg" : "text-subtle"}>{step}</span>
            </li>
          );
        })}
      </ol>
      <div className="mt-4 overflow-hidden rounded-xl border border-border">
        {lines.map((line) => {
          const marked = line.n === 11 && phase >= 4;
          return (
            <div
              key={line.n}
              className={`flex gap-3 border-t border-border px-3 py-2 font-mono text-xs first:border-t-0 ${marked ? "bg-danger/10 text-fg" : "text-muted"}`}
            >
              <span className={`w-6 shrink-0 ${marked ? "text-danger" : "text-subtle"}`}>
                {line.n}
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{line.text}</span>
            </div>
          );
        })}
        {phase >= 4 && types && (
          <p className="border-t border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {types.label}: {types.detail.replace(/^src\/cart\.ts:\s*/, "")}
          </p>
        )}
      </div>
    </Frame>
  );
}
