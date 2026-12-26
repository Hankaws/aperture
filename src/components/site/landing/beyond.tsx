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

export function AgentsStory() {
  const held = EXAMPLE.answer.split("\n")[0] ?? "";
  const marked = EXAMPLE.answer.split("\n").find((line) => line.includes("> 4 |")) ?? "";
  const types = ANSWER.find((row) => row.mark === "✗")?.text ?? "";
  return (
    <section id="agents" className="border-t border-border">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-5 sm:py-28">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <h2 className="max-w-xl text-[clamp(2.2rem,4vw,3.25rem)] leading-[1.05] font-medium tracking-[-0.03em] text-balance">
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
          Claude Code, Cursor or Grok Bot gets the same checks before it changes a file.
        </p>
        <div className="mt-12 grid items-stretch gap-4 lg:grid-cols-3">
          <article className="flex flex-col rounded-3xl border border-border bg-surface p-6 sm:p-7">
            <h3 className="text-2xl font-medium tracking-tight">It calls check_change</h3>
            <p className="mt-3 text-sm leading-6 text-muted">
              The answer is one list: what parsed, what failed, and what this server does not run.
            </p>
            <ul className="mt-8 divide-y divide-border rounded-2xl border border-border bg-bg px-4">
              {ANSWER.map((row) => (
                <Row key={row.text} {...row} />
              ))}
            </ul>
          </article>
          <article className="flex flex-col rounded-3xl border border-border bg-surface p-6 sm:p-7">
            <h3 className="text-2xl font-medium tracking-tight">A red check names the line</h3>
            <p className="mt-3 text-sm leading-6 text-muted">
              The type error is on the call, not only in a summary.
            </p>
            <div className="mt-auto rounded-2xl border border-border bg-bg p-4 pt-8">
              <p className="font-mono text-xs text-subtle">src/cart.ts</p>
              <p className="mt-3 rounded-lg bg-danger/10 px-3 py-2 font-mono text-xs leading-6 text-fg [overflow-wrap:anywhere]">
                {marked.replace(/^\s*>\s*/, "")}
              </p>
              <p className="mt-3 text-sm text-danger [overflow-wrap:anywhere]">{types}</p>
            </div>
          </article>
          <article className="flex flex-col rounded-3xl border border-border bg-surface p-6 sm:p-7">
            <h3 className="text-2xl font-medium tracking-tight">It is told not to apply</h3>
            <p className="mt-3 text-sm leading-6 text-muted">
              While a check is red, the answer says to fix the line and call again.
            </p>
            <p className="mt-auto rounded-2xl border border-border bg-bg p-4 text-sm leading-6 text-fg">
              {held}
            </p>
          </article>
        </div>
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
