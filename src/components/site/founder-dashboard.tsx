import { useState, useEffect } from "react";
import { readFounderDashboard } from "@/lib/billing/founder-api";
import { Button } from "@/components/ui/button";

type Report = Awaited<ReturnType<typeof readFounderDashboard>>;
const dollars = (value: number) =>
  value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
function range(low: number, high: number) {
  return low === high ? dollars(high) : dollars(low) + " – " + dollars(high);
}

export function FounderDashboard() {
  const [report, setReport] = useState<Report>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void readFounderDashboard()
      .then((value) => {
        if (live) setReport(value);
      })
      .catch(() => {
        if (live) setReport(null);
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [refresh]);
  if (!report) return null;
  return (
    <section
      className="rounded-2xl border border-border bg-surface p-5"
      aria-labelledby="founder-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-widest text-subtle uppercase">
            Founder · Read only
          </p>
          <h2 className="mt-1 text-xl font-medium tracking-tight" id="founder-heading">
            Subscription overview
          </h2>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setRefresh((n) => n + 1);
          }}
        >
          {busy ? "Refreshing…" : "Refresh"}
        </Button>
      </div>
      {report.snapshot ? (
        <FounderSummary data={report.snapshot} />
      ) : (
        <p role="alert">
          Billing data is unavailable. Verify the founding migration and database access.
        </p>
      )}
    </section>
  );
}

export function FounderSummary({ data }: { data: NonNullable<NonNullable<Report>["snapshot"]> }) {
  const sum = (
    key: "lower" | "upper" | "active" | "seats" | "due" | "ending" | "review" | "idle" | "excluded",
  ) => data.plans.reduce((n, p) => n + p[key], 0);
  return (
    <>
      <p className="mt-2 text-xs text-muted" role="status">
        Updated {new Date(data.asOf).toLocaleString()}
      </p>
      <div className="mt-5 rounded-xl bg-elevated p-4">
        <p className="text-sm text-muted">Estimated recurring revenue · USD per month</p>
        <p className="mt-1 text-3xl font-medium tracking-tight tabular-nums">
          {range(sum("lower"), sum("upper"))}
        </p>
        <p className="mt-2 text-sm">
          {sum("active")} renewing monthly subscriptions · {sum("seats")} seats
        </p>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          The low estimate applies founding rates to accounts with a matching reservation. The high
          estimate uses list prices. Discount expiry is unverified. Excludes trials, annual plans,
          overdue payments and scheduled cancellations.
        </p>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {data.plans.map((plan) => (
          <div key={plan.plan} className="rounded-xl border border-border p-4">
            <h3 className="font-medium">{plan.name}</h3>
            <p className="mt-1 text-sm text-muted">
              {plan.active} subscriptions · {plan.seats} seats
            </p>
            <p className="mt-2 text-xl font-medium tabular-nums">{range(plan.lower, plan.upper)}</p>
            <p className="mt-4 text-sm">Founding places remaining</p>
            <p className="text-sm tabular-nums">
              {plan.available} of {plan.capacity}
            </p>
            <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-elevated">
              <div
                className="h-full rounded-full bg-accent"
                style={{ width: (plan.available / plan.capacity) * 100 + "%" }}
              />
            </div>
            <p className="mt-2 text-xs text-muted">
              {plan.pending} unpaid · {plan.idle} idle for 24 hours or more
            </p>
          </div>
        ))}
      </div>
      <FounderHistory history={data.history} />
      <h3 className="mt-5 font-medium">Billing review</h3>
      <dl className="mt-2 divide-y divide-border text-sm">
        {Object.entries({
          "Past due": sum("due"),
          "Scheduled cancellations": sum("ending"),
          "Unmatched reservations": sum("review"),
          "Billing operations over 15 minutes or missing start time": data.stalled,
          "Duplicate subscription IDs": data.duplicates,
          "Other active subscriptions excluded from estimate": sum("excluded"),
        }).map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 py-2">
            <dt className="text-muted">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-muted">
        Based on local billing records. Verify flagged transactions in Paddle before releasing a
        reservation or retrying a payment.
      </p>
    </>
  );
}

type History = NonNullable<NonNullable<Report>["snapshot"]>["history"];
const rate = (ratio: number | null) => (ratio === null ? "—" : (ratio * 100).toFixed(1) + "%");

function FounderHistory({ history }: { history: History }) {
  const [days, setDays] = useState(7);
  return (
    <section className="mt-6" aria-labelledby="founder-history">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium" id="founder-history">
          Subscription trends
        </h3>
        {history?.length ? (
          <div className="flex gap-1">
            {[7, 30].map((n) => (
              <Button
                key={n}
                variant={days === n ? "default" : "outline"}
                size="sm"
                aria-pressed={days === n}
                onClick={() => setDays(n)}
              >
                {n} days
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      {!history ? (
        <p role="alert" className="mt-2 text-sm">
          History unavailable. Check the daily history migration.
        </p>
      ) : !history.length ? (
        <p className="mt-2 text-sm text-muted">
          Waiting for a scheduled snapshot. Daily changes need two consecutive UTC dates.
        </p>
      ) : (
        <>
          <div
            className="mt-3 overflow-x-auto"
            tabIndex={0}
            role="region"
            aria-label="Daily subscription metrics"
          >
            <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
              <caption className="pb-2 text-left text-xs text-muted">
                First scheduled observation per UTC day · newest first
              </caption>
              <thead>
                <tr>
                  {[
                    "Date",
                    "Pro",
                    "Team",
                    "Seats",
                    "Net change",
                    "Conversion",
                    "Churn",
                    "Est. monthly USD",
                  ].map((label) => (
                    <th key={label} scope="col" className="px-2 py-2 font-medium first:text-left">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {!history.some((row) => row.age < days) && (
                  <tr>
                    <td colSpan={8} className="py-3 text-left">
                      No snapshots in this period.
                    </td>
                  </tr>
                )}
                {history
                  .filter((row) => row.age < days)
                  .map((row) => (
                    <tr key={row.day} className="border-t border-border">
                      <th scope="row" className="px-2 py-2 text-left font-normal">
                        {row.day}
                      </th>
                      <td className="px-2">{row.pro}</td>
                      <td className="px-2">{row.team}</td>
                      <td className="px-2">{row.seats}</td>
                      <td className="px-2">
                        {row.growth === null ? "—" : row.growth > 0 ? "+" + row.growth : row.growth}
                      </td>
                      <td className="px-2">{rate(row.conversion)}</td>
                      <td className="px-2">{rate(row.churn)}</td>
                      <td className="px-2">{range(row.low, row.high)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            Net change counts renewing monthly subscriptions. Conversion is the share of yesterday’s
            Hobby accounts without a subscription that joined this group. Churn is the share that
            left it, including scheduled cancellations, overdue accounts and moves to annual plans.
            A dash means the previous day or starting group was missing.
          </p>
        </>
      )}
    </section>
  );
}
