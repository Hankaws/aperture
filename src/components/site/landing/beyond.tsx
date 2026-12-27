import { Link } from "@tanstack/react-router";
import { EXAMPLE } from "@/lib/mcp-server/example";
import { MascotAvatar } from "@/components/bot/mascot";
import { mascotFor } from "@/lib/bot/mascot";
import { ACTION_USES, RUN_EXAMPLE } from "../../../../packages/agent-check/src/run-example.ts";
import { Frame } from "./story";
import { useClock, useSoftLoop } from "./use-clock";
import { usePrefersReducedMotion } from "./use-reduced-motion";

const TONE: Record<string, string> = { "✓": "text-ok", "✗": "text-danger", "–": "text-subtle" };

/** The rows of a real check_change answer, the one /agents shows and a test keeps word for word. */
const ANSWER = EXAMPLE.answer
  .split("\n")
  .filter((line) => /^[✓✗–] /.test(line))
  .map((line) => ({ mark: line[0]!, text: line.slice(2) }));

export function AgentsStory() {
  const reduced = usePrefersReducedMotion();
  const beat = useSoftLoop(6, 480, 2800, reduced);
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
  const shown = (step: number) =>
    !beat.leaving && beat.phase >= step ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0";
  const stage = beat.leaving ? "opacity-0" : "opacity-100";
  return (
    <section id="agents" className="border-t border-border">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-5 sm:py-28">
        <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-4">
          <h2 className="max-w-xl text-[clamp(2.4rem,4.2vw,3.5rem)] leading-[1.05] font-medium tracking-[-0.03em] text-balance">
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
        <div className="mt-12 grid items-stretch gap-4 lg:grid-cols-3">
          <article className="flex flex-col overflow-hidden rounded-3xl border border-border bg-surface p-6 sm:p-7">
            <h3 className="min-h-14 text-[1.65rem] leading-tight font-medium tracking-tight">
              It asks before it writes
            </h3>
            <p className="mt-3 min-h-12 text-[15px] leading-6 text-muted">
              The agent calls check_change. The answer is the same list the editor shows.
            </p>
            <div
              className={`mt-8 flex h-72 flex-col overflow-hidden rounded-2xl border border-border bg-bg transition-opacity duration-700 ease-in-out motion-reduce:opacity-100 ${stage}`}
            >
              <p className="flex items-center gap-2 border-b border-border px-4 py-3 text-sm">
                <MascotAvatar mascot={mascotFor("lens")} size={22} label="" />
                <span className="font-medium">Agent</span>
                <span className="editor-caret ml-auto inline-block h-4 w-px bg-current" />
              </p>
              <ul className="flex flex-1 flex-col justify-center px-3">
                {ANSWER.map((row, i) => {
                  const on = !beat.leaving && beat.phase >= i;
                  return (
                    <li
                      key={row.text}
                      className={`flex items-center gap-2.5 px-1 py-2 text-sm transition duration-500 ease-in-out motion-reduce:translate-y-0 motion-reduce:opacity-100 ${row.mark === "✗" && on ? "rounded-lg bg-danger/10" : ""} ${shown(i)}`}
                      style={reduced ? undefined : { transitionDelay: `${i * 70}ms` }}
                    >
                      <span
                        className={`inline-block w-4 origin-center text-center transition duration-500 ease-out motion-reduce:scale-100 ${on ? "scale-100" : "scale-50"} ${TONE[row.mark] ?? "text-subtle"}`}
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
          <article className="flex flex-col overflow-hidden rounded-3xl border border-border bg-surface p-6 sm:p-7">
            <h3 className="min-h-14 text-[1.65rem] leading-tight font-medium tracking-tight">
              A red check names the line
            </h3>
            <p className="mt-3 min-h-12 text-[15px] leading-6 text-muted">
              The type error comes back on the call, so the agent can fix that line.
            </p>
            <div
              className={`mt-8 flex h-72 flex-col overflow-hidden rounded-2xl border border-border bg-bg transition-opacity duration-700 ease-in-out motion-reduce:opacity-100 ${stage}`}
            >
              <p className="border-b border-border px-4 py-3 font-mono text-xs text-subtle">
                src/cart.ts
              </p>
              <div className="flex flex-1 flex-col justify-center font-mono text-xs leading-6">
                {lines.map((line) => {
                  const hot = line.hot && !beat.leaving && beat.phase >= 2;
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
                className={`border-t border-border px-4 py-3 text-sm text-danger transition duration-500 ease-in-out motion-reduce:translate-y-0 motion-reduce:opacity-100 ${shown(3)}`}
              >
                {reason}
              </p>
            </div>
          </article>
          <article className="flex flex-col overflow-hidden rounded-3xl border border-border bg-surface p-6 sm:p-7">
            <h3 className="min-h-14 text-[1.65rem] leading-tight font-medium tracking-tight">
              It is told not to apply
            </h3>
            <p className="mt-3 min-h-12 text-[15px] leading-6 text-muted">
              While a check is red, the answer says to stop and call again after the line is fixed.
            </p>
            <div
              className={`mt-8 flex h-72 flex-col rounded-2xl bg-elevated p-4 transition-opacity duration-700 ease-in-out motion-reduce:opacity-100 ${stage}`}
            >
              <p className="flex items-center gap-2 text-sm font-medium">
                <MascotAvatar mascot={mascotFor("iris")} size={22} label="" />
                check_change
              </p>
              <p className="mt-3 text-sm leading-6">{held}</p>
              <p className="mt-auto flex items-center gap-3 pt-4 text-sm">
                <span
                  className={`inline-flex h-9 origin-left items-center rounded-full bg-fg px-3.5 font-medium text-bg transition duration-500 ease-out motion-reduce:translate-y-0 motion-reduce:scale-100 motion-reduce:opacity-100 ${shown(4)} ${!beat.leaving && beat.phase >= 4 ? "scale-100" : "scale-95"}`}
                >
                  Call again
                </span>
                <span
                  className={`text-muted transition duration-500 ease-in-out motion-reduce:translate-y-0 motion-reduce:opacity-100 ${shown(5)}`}
                >
                  Fix the line
                </span>
              </p>
            </div>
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
