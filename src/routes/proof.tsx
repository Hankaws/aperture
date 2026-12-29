import { createFileRoute, Link } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { SitePage } from "@/components/site/site-page";
import { PageFrame } from "@/components/app/page-frame";
import { ExampleCounts } from "@/components/site/example-counts";
import { cn } from "@/lib/utils";
import data from "@/lib/proof/results.json";
import recheckData from "@/lib/proof/recheck.json";
import { prHref, type ProofRecheck, type ProofResults } from "@/lib/proof/results";

export const Route = createFileRoute("/proof")({
  head: () => pageHead("proof"),
  component: ProofPage,
});

const results = data as ProofResults;
const recheck = recheckData as ProofRecheck;
const s = results.counts;
const h = results.headlines;
const CSV_PATH = "docs/proof-action/dataset.csv";

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <p className="text-2xl font-medium tracking-tight tabular-nums">{value}</p>
      <p className="mt-1 text-sm leading-snug text-muted">{label}</p>
    </div>
  );
}

function PrLink({ slug, url, className }: { slug: string; url: string; className?: string }) {
  const href = prHref(slug, url);
  if (!href)
    return (
      <span className={cn("font-mono [overflow-wrap:anywhere] text-muted", className)}>
        {slug} <span className="font-sans text-subtle">(no longer on GitHub)</span>
      </span>
    );
  return (
    <a
      href={href}
      className={cn(
        "font-mono [overflow-wrap:anywhere] text-fg underline underline-offset-2",
        className,
      )}
    >
      {slug}
    </a>
  );
}

/** How many could not run for each reason, as "12 because …, 2 because …". */
function reasonCounts(rows: ProofRecheck["couldntRun"]): string {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.reason, (counts.get(row.reason) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([reason, n]) => `${n} because ${reason}`)
    .join(", ");
}

function Recheck() {
  const c = recheck.counts;
  const right = recheck.reds.filter((row) => row.reading === "right");
  return (
    <section className="mt-12 rounded-xl border border-border bg-surface p-5">
      <h2 className="text-lg font-medium tracking-tight">
        Re-checked with v{recheck.apertureVersion}
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-pretty text-muted">
        On {recheck.measuredOn} ({recheck.measuredZone}), the same {c.dataset} pull requests were
        checked again with Aperture{" "}
        <a
          href={`https://github.com/Hankaws/aperture/commit/${recheck.apertureSha}`}
          className="font-mono text-fg underline underline-offset-2"
        >
          {recheck.apertureSha.slice(0, 7)}
        </a>{" "}
        (the checks v{recheck.apertureVersion} ships, Agent Check {recheck.agentCheckRelease}). Only
        the checks that read the code ran: parse, imports, types, safety, and the rule against
        removing tests. Tests did not run, so these numbers are not the ones above and do not add to
        them.
      </p>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <Stat value={`${c.red} of ${c.checked}`} label="pull requests checked that were red" />
        <Stat value={`${right.length} of ${c.red}`} label="of those reds that were right" />
        <Stat
          value={String(recheck.fixed.length)}
          label="false reds an earlier reading found, fixed before this run"
        />
      </div>
      <p className="mt-5 text-sm leading-relaxed text-pretty text-muted">
        {c.ran} ran. {c.checked} were checked: {c.red} red, {c.clear} clear ({c.clearWithLook} of
        them with something to look at). {c.tooLarge} were over the read limit, and{" "}
        {c.nothingToCheck} changed only binary or oversized files. {c.couldntRun} could not be run
        by this measurement: {reasonCounts(recheck.couldntRun)}.
      </p>
      <h3 className="mt-6 text-base font-medium tracking-tight">Every red, read</h3>
      <ul className="mt-3 space-y-3 text-sm leading-relaxed text-pretty text-muted">
        {recheck.reds.map((row) => (
          <li key={row.slug}>
            <PrLink slug={row.slug} url={row.url} />{" "}
            <span className={row.reading === "right" ? "text-subtle" : "text-warn"}>
              (
              {row.reading === "right"
                ? "right"
                : row.reading === "wrong"
                  ? "false red"
                  : "from how this was measured"}
              )
            </span>
            . {row.note}
          </li>
        ))}
      </ul>
      <h3 className="mt-6 text-base font-medium tracking-tight">Fixed before this run</h3>
      <ul className="mt-3 space-y-3 text-sm leading-relaxed text-pretty text-muted">
        {recheck.fixed.map((row) => (
          <li key={row.slug}>
            <PrLink slug={row.slug} url={row.url} />. {row.note}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ProofPage() {
  const truePositives = results.ciPassingReds.filter((row) => row.verdict === "true-positive");
  const falsePositives = results.ciPassingReds.filter((row) => row.verdict === "false-positive");
  return (
    <PageFrame>
      <main className={SitePage.main}>
        <div className={SitePage.prose}>
          <p className={SitePage.eyebrow}>Proof</p>
          <h1 className={SitePage.title}>How the Action does on real pull requests</h1>
          <p className="mt-4 text-sm leading-relaxed text-pretty text-muted">
            The editor already has a benchmark of written cases. This page is a separate
            measurement: the Agent Check GitHub Action, run in full (parse, imports, types, tests,
            safety) on {s.dataset} real agent pull requests. Misses and false reds are listed. No
            number here is a forecast of how it will do on your repository.
          </p>

          <div className="mt-8 grid gap-3 sm:grid-cols-3">
            <Stat
              value={`${h.precisionCiPassing.true} of ${h.precisionCiPassing.total}`}
              label="reds on pull requests whose own CI passed that were real defects"
            />
            <Stat
              value={`${h.recallSubsetSameProblem.caught} of ${h.recallSubsetSameProblem.total}`}
              label="build, test or lint CI failures caught on the same problem"
            />
            <Stat
              value={`${h.recall71SameProblem.caught} of ${h.recall71SameProblem.ran}`}
              label={`same-problem catches on the 71 whose CI failed and that we could run (${h.recall71SameProblem.couldntRun} timed out cloning)`}
            />
          </div>

          <p className="mt-6 text-sm leading-relaxed text-pretty text-muted">
            On the same {s.dataset} pull requests, the public{" "}
            <Link to="/check" className="text-fg underline underline-offset-2">
              /check
            </Link>{" "}
            page (after the parse-fix in{" "}
            <a
              href="https://github.com/Hankaws/aperture/pull/276"
              className="text-fg underline underline-offset-2"
            >
              #276
            </a>
            ) was red on {h.checkOnThisSet.red}, of which {h.checkPrecision.true} were real defects
            ({h.checkPrecision.true} of {h.checkPrecision.total}), and it caught the same problem on{" "}
            {h.checkRecall71.caught} of {h.checkRecall71.total} whose CI failed. Types did not run
            on /check for any of the {s.dataset}. The Action ran types on {s.typesRan} of the{" "}
            {s.fullyChecked} it fully checked, and tests on {s.testsRan}.
          </p>

          <Recheck />

          <h2 className="mt-12 text-lg font-medium tracking-tight">The set</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-pretty text-muted">
            <li>
              {s.dataset} public agent pull requests from the same list used to measure /check:{" "}
              {results.sets["A-recent"]} recent ones, and {results.sets["B-ci-failed"]} whose own CI
              had failed. Of those 71, {s.subset.total} failed a build, test or lint job, 24 a
              deploy job, and 18 a policy or scanner job, by the job name.
            </li>
            <li>
              {s.ran} ran. {s.fullyChecked} were fully checked: {s.red} red, {s.clearFullyChecked}{" "}
              clear. {s.notChecked} were not checked because the repository was over the Action's
              5,000-file or 50 MB read limit, or every changed file was binary or over 1 MB.{" "}
              {s.couldntRun} could not be cloned in time and are not in the scores:{" "}
              {results.couldntRun.map((row, i) => (
                <span key={row.slug}>
                  {i > 0 ? " and " : ""}
                  <PrLink slug={row.slug} url={row.url} />
                </span>
              ))}
              .
            </li>
            <li>
              Measured on {results.measuredOn} in {results.measuredZone}, against Aperture{" "}
              <a
                href={`https://github.com/Hankaws/aperture/commit/${results.apertureSha}`}
                className="font-mono text-fg underline underline-offset-2"
              >
                {results.apertureSha.slice(0, 7)}
              </a>{" "}
              (v{results.apertureVersion}). Tests were given {results.testTimeoutMinutes} minutes;
              the Action's default is {results.actionDefaultTestMinutes}. Each checkout was a public
              clone in a sandbox, with no credentials and no comments posted.
            </li>
          </ul>

          <h2 className="mt-12 text-lg font-medium tracking-tight">
            Reds on pull requests whose CI passed
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-pretty text-muted">
            These {h.precisionCiPassing.total} are the cleanest test of false alarms: the Action was
            red, and the pull request's own CI was not. {h.precisionCiPassing.true} are real
            defects, {h.precisionCiPassing.false} are not. That is {h.precisionCiPassing.true} of{" "}
            {h.precisionCiPassing.total}, worse than /check's {h.checkPrecision.true} of{" "}
            {h.checkPrecision.total} on this set, and it should be read that way.
          </p>
          <h3 className="mt-8 text-base font-medium tracking-tight">Real defects</h3>
          <ul className="mt-3 space-y-3 text-sm leading-relaxed text-pretty text-muted">
            {truePositives.map((row) => (
              <li key={row.slug}>
                <PrLink slug={row.slug} url={row.url} />. {row.note}
              </li>
            ))}
          </ul>
          <h3 className="mt-8 text-base font-medium tracking-tight">False reds</h3>
          <ul className="mt-3 space-y-3 text-sm leading-relaxed text-pretty text-muted">
            {falsePositives.map((row) => (
              <li key={row.slug}>
                <PrLink slug={row.slug} url={row.url} />. {row.note}
              </li>
            ))}
          </ul>

          <h2 className="mt-12 text-lg font-medium tracking-tight">Recall on CI failures</h2>
          <p className="mt-3 text-sm leading-relaxed text-pretty text-muted">
            A catch counts only when the Action was red on the same problem the pull request's own
            CI failed on, not merely because the Action was red. On the {s.subset.total} build, test
            or lint failures, that happened for {h.recallSubsetSameProblem.caught} of{" "}
            {h.recallSubsetSameProblem.total}. On the 71, it happened for{" "}
            {h.recall71SameProblem.caught} of the {h.recall71SameProblem.ran} that ran (one clone
            timed out). Those {h.recall71SameProblem.caught} are the same three /check counted.
          </p>
          <ul className="mt-3 space-y-3 text-sm leading-relaxed text-pretty text-muted">
            {results.sameProblem.map((row) => (
              <li key={row.slug}>
                <PrLink slug={row.slug} url={row.url} />. {row.note}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm leading-relaxed text-pretty text-muted">
            Two further type findings may overlap with a types or test CI job (
            {results.otherReds
              .filter(
                (row) =>
                  row.slug === "inference-sh/sdk-js#813" ||
                  row.slug === "camp-candor/000.microservice-audio#13",
              )
              .map((row, i) => (
                <span key={row.slug}>
                  {i > 0 ? " and " : ""}
                  <PrLink slug={row.slug} url={row.url} />
                </span>
              ))}
            ). They are not in the headline recall, because that was not confirmed from the CI log.
          </p>

          <h2 className="mt-12 text-lg font-medium tracking-tight">
            Misses on the build, test or lint subset
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-pretty text-muted">
            The Action was clear on these {results.subsetMisses.length} of the {s.subset.total}.
            Each line is why it missed that pull request's CI failure.
          </p>
          <ul className="mt-3 space-y-3 text-sm leading-relaxed text-pretty text-muted">
            {results.subsetMisses.map((row) => (
              <li key={row.slug}>
                <PrLink slug={row.slug} url={row.url} />. {row.note}
              </li>
            ))}
          </ul>

          <h2 className="mt-12 text-lg font-medium tracking-tight">Why those misses happen</h2>
          <ul className="mt-3 space-y-3 text-sm leading-relaxed text-pretty text-muted">
            {results.missCauses.map((row) => (
              <li key={row.title}>
                <span className="text-fg">{row.title}.</span> {row.detail} What would help:{" "}
                {row.fix}
              </li>
            ))}
          </ul>

          <h2 className="mt-12 text-lg font-medium tracking-tight">The other reds</h2>
          <p className="mt-3 text-sm leading-relaxed text-pretty text-muted">
            Besides the {h.precisionCiPassing.total} above and the confirmed same-problem catches,
            the Action was red on {results.otherReds.length} more pull requests. Two are fair policy
            flags (tests removed, while <span className="font-mono text-fg">npm test</span> still
            passed, or tests removed with a removed feature). Five are false or environmental (a
            missing generated file, an unresolved import alias, typings, or a test that needs a
            network API). The rest are type findings that may be real but were not confirmed as the
            CI failure, including one recent PR outside the original 71.
          </p>
          <ul className="mt-3 space-y-3 text-sm leading-relaxed text-pretty text-muted">
            {results.otherReds.map((row) => (
              <li key={row.slug}>
                <PrLink slug={row.slug} url={row.url} />{" "}
                <span className="text-subtle">
                  (
                  {row.verdict === "fair-flag"
                    ? "fair flag"
                    : row.verdict === "false-positive"
                      ? "false red"
                      : "unconfirmed"}
                  )
                </span>
                . {row.note}
              </li>
            ))}
          </ul>

          <h2 className="mt-12 text-lg font-medium tracking-tight">How it was measured</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-pretty text-muted">
            {results.limits.map((line) => (
              <li key={line}>{line}</li>
            ))}
            <li>
              The full per-pull-request table is below, and as a CSV at{" "}
              <span className="font-mono text-fg">{CSV_PATH}</span> in this repository. A{" "}
              <Link to="/benchmark" className="text-fg underline underline-offset-2">
                /benchmark
              </Link>{" "}
              page already reports the editor checks on written cases; the two are not the same
              score.
            </li>
          </ul>

          <h2 className="mt-12 text-lg font-medium tracking-tight">Every pull request</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-xs text-subtle">
                <tr className="border-b border-border">
                  <th className="py-2 pr-3 font-normal">Pull request</th>
                  <th className="py-2 pr-3 font-normal">CI</th>
                  <th className="py-2 pr-3 font-normal">Action</th>
                  <th className="py-2 font-normal">Reading</th>
                </tr>
              </thead>
              <tbody>
                {results.prs.map((row) => (
                  <tr key={row.slug} className="border-b border-border align-top">
                    <td className="py-2 pr-3">
                      <PrLink slug={row.slug} url={row.url} className="text-xs" />
                    </td>
                    <td className="py-2 pr-3 text-xs text-muted">
                      {row.inSubset
                        ? "build/test/lint"
                        : row.ciCategory === "no_ci_fail"
                          ? "passed"
                          : row.ciCategory}
                    </td>
                    <td
                      className={cn(
                        "py-2 pr-3 text-xs tabular-nums",
                        row.status === "couldn't-run" || row.status === "not-checked"
                          ? "text-subtle"
                          : row.actionVerdict === "red"
                            ? "text-danger"
                            : "text-muted",
                      )}
                    >
                      {row.status === "couldn't-run"
                        ? "could not run"
                        : row.status === "not-checked"
                          ? "not checked"
                          : row.actionVerdict}
                    </td>
                    <td className="py-2 text-xs text-muted">
                      {row.judgment === "true-positive"
                        ? "true positive"
                        : row.judgment === "false-positive"
                          ? "false positive"
                          : row.judgment === "same-problem"
                            ? "same problem as CI"
                            : row.judgment === "fair-flag"
                              ? "fair flag"
                              : row.judgment === "uncertain"
                                ? "unconfirmed"
                                : row.judgment === "miss"
                                  ? "miss"
                                  : row.judgment === "not-checked"
                                    ? "over the size limit, or nothing to check"
                                    : row.judgment === "couldn't-run"
                                      ? row.note
                                      : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2 className="mt-12 text-lg font-medium tracking-tight">Does the example help?</h2>
          <p className="mt-3 text-sm leading-relaxed text-pretty text-muted">
            A separate question from the measurement above: whether the example result on the home
            page and on{" "}
            <Link to="/check" className="text-fg underline underline-offset-2">
              /check
            </Link>{" "}
            leads people on to a check of their own, and on to adding the check to their repository.
            These are the site&apos;s own anonymous daily counts, with nothing kept about who (
            <Link to="/privacy" className="text-fg underline underline-offset-2">
              what is counted
            </Link>
            ). Browsers that ask not to be tracked are not in them.
          </p>
          <ExampleCounts />
        </div>
      </main>
    </PageFrame>
  );
}
