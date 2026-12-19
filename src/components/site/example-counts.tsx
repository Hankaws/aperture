import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { dayOf, type CountSummary } from "@/lib/event-counts";

type Loaded = { state: "loading" } | { state: "failed" } | { state: "done"; summary: CountSummary };

/** The last `days` UTC days up to today, oldest first: every day gets a bar, counted or not. */
function lastDays(days: number, now: number): string[] {
  return Array.from({ length: days }, (_, i) => dayOf(now - (days - 1 - i) * 86_400_000));
}

const shortDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <p className="text-2xl font-medium tracking-tight tabular-nums">{value}</p>
      <p className="mt-1 text-sm leading-snug text-muted">{label}</p>
    </div>
  );
}

/**
 * Whether the example result helps: the site's own anonymous counts (/api/counts,
 * event-counts.ts) for the last 30 days. How often an example was opened, how often a real check
 * followed in the same tab, and examples opened by day. Read in the browser, so the page itself
 * stays the same for everyone.
 */
export function ExampleCounts() {
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  useEffect(() => {
    let cancel = false;
    fetch("/api/counts")
      .then((res) => (res.ok ? (res.json() as Promise<CountSummary>) : Promise.reject()))
      .then((summary) => !cancel && setLoaded({ state: "done", summary }))
      .catch(() => !cancel && setLoaded({ state: "failed" }));
    return () => {
      cancel = true;
    };
  }, []);

  if (loaded.state === "loading")
    return <p className="mt-3 text-sm text-muted">Reading the counts…</p>;
  if (loaded.state === "failed")
    return <p className="mt-3 text-sm text-muted">The counts could not be read just now.</p>;

  const { summary } = loaded;
  const opened = (day: string) =>
    (summary.events["example-home"].byDay[day] ?? 0) +
    (summary.events["example-check"].byDay[day] ?? 0);
  const after = (day: string) => summary.events["check-after-example"].byDay[day] ?? 0;
  const added = (day: string) => summary.events["add-after-example"].byDay[day] ?? 0;
  const shared = (day: string) => summary.events["result-shared"].byDay[day] ?? 0;
  const days = lastDays(summary.days, Date.now());
  const totalOpened = summary.events["example-home"].total + summary.events["example-check"].total;
  const totalAfter = summary.events["check-after-example"].total;
  const totalAdded = summary.events["add-after-example"].total;
  const totalShared = summary.events["result-shared"].total;
  const totalOpenedShared = summary.events["shared-opened"].total;
  const share = (rate: number | null) =>
    rate === null ? "" : `: ${Math.round(rate * 100)}% of the examples opened`;
  const most = Math.max(1, ...days.map(opened));

  if (totalOpened === 0)
    return (
      <p className="mt-3 text-sm text-pretty text-muted">
        No example has been opened in the last {summary.days} days yet. The counts start the day
        this was deployed.
      </p>
    );

  return (
    <div data-example-counts>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <Stat
          value={String(totalOpened)}
          label={`examples opened in the last ${summary.days} days`}
        />
        <Stat
          value={String(totalAfter)}
          label={`real checks that followed one in the same tab${share(summary.followThrough)}`}
        />
        <Stat
          value={String(totalAdded)}
          label={`times "Check every new change" was pressed after one${share(summary.addThrough)}`}
        />
      </div>
      <p className="mt-3 text-sm text-pretty text-muted" data-results-shared>
        Apart from the example: <span className="text-fg tabular-nums">{totalShared}</span> checked{" "}
        {totalShared === 1 ? "result was" : "results were"} passed on in the same {summary.days}{" "}
        days, as a picture, a link or a post, and{" "}
        <span className="text-fg tabular-nums">{totalOpenedShared}</span>{" "}
        {totalOpenedShared === 1 ? "link someone passed on was" : "links someone passed on were"}{" "}
        opened.
      </p>

      <figure className="mt-6">
        <figcaption className="text-sm text-muted">
          Examples opened each day (UTC), the last {summary.days} days
        </figcaption>
        {/* One series, so no legend; each bar names its day and count, and the table below has them all. */}
        <div
          className="mt-3 flex h-32 items-end gap-0.5 border-b border-border"
          role="img"
          aria-label={`Examples opened each day, the last ${summary.days} days: ${totalOpened} in all, at most ${most} in a day.`}
        >
          {days.map((day) => {
            const n = opened(day);
            return (
              <div
                key={day}
                className="group relative flex h-full min-w-0 flex-1 items-end"
                title={`${shortDay(day)}: ${n} opened, ${after(day)} checked after, ${added(day)} added after, ${shared(day)} passed on`}
              >
                <div
                  className="w-full rounded-t-[4px] bg-accent group-hover:opacity-80"
                  style={{ height: n === 0 ? 0 : `max(${(n / most) * 100}%, 3px)` }}
                />
              </div>
            );
          })}
        </div>
        <div className="mt-1 flex justify-between text-xs text-subtle tabular-nums">
          <span>{shortDay(days[0]!)}</span>
          <span>{shortDay(days.at(-1)!)}</span>
        </div>
      </figure>

      <details className="group mt-4 text-sm">
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
          Every day, as a table
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-sm tabular-nums">
            <thead className="text-xs text-subtle">
              <tr className="border-b border-border">
                <th className="py-2 pr-3 font-normal">Day (UTC)</th>
                <th className="py-2 pr-3 font-normal">Opened</th>
                <th className="py-2 pr-3 font-normal">Checked after</th>
                <th className="py-2 pr-3 font-normal">Added after</th>
                <th className="py-2 font-normal">Passed on</th>
              </tr>
            </thead>
            <tbody>
              {[...days].reverse().map((day) => (
                <tr key={day} className="border-b border-border/60">
                  <td className="py-1.5 pr-3 whitespace-nowrap text-muted">
                    <time dateTime={day}>{shortDay(day)}</time>
                  </td>
                  <td className="py-1.5 pr-3">{opened(day)}</td>
                  <td className="py-1.5 pr-3">{after(day)}</td>
                  <td className="py-1.5 pr-3">{added(day)}</td>
                  <td className="py-1.5">{shared(day)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
