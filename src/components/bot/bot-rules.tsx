import { useEffect, useState } from "react";
import { botRulePull, botRules } from "@/lib/github/bot";
import { Button } from "@/components/ui/button";

type Line = { effect: "deny" | "allow"; action: string; initiator: string; why: string };
type Pull = { busy?: "allow" | "keep"; error?: string; url?: string };

const NAMED_ACTION = new Set([
  "reply",
  "open-pr",
  "push",
  "fix-red",
  "do-brief",
  "comment",
  "slack",
  "sandbox",
]);
const NAMED_WHO = new Set(["person", "tick", "schedule", "always-allow"]);

function namedPair(action: string, initiator: string): boolean {
  return NAMED_ACTION.has(action) && NAMED_WHO.has(initiator);
}

/** Denies, and allows that are not "anyone may reply". The ordinary allows stay under All rules. */
function isException(line: Line): boolean {
  return line.effect === "deny" || (line.initiator !== "*" && line.action !== "reply");
}

const WHO: Record<string, string> = {
  "*": "anyone",
  person: "a person",
  tick: "a tick",
  schedule: "a schedule",
  "always-allow": "work the bot starts itself",
};

/**
 * What `.aperture/bot.json` on the default branch allows, before a run.
 * No file means the built-in rules, which the server returns as `default`.
 * The exceptions (a tick cannot push, a person can) come first.
 */
export function BotRules({ repo }: { repo: string }) {
  const [state, setState] = useState<
    | { ok: true; source: string; branch: string; error: string | null; lines: Line[] }
    | { ok: false; error: string }
    | null
  >(null);
  const [pulls, setPulls] = useState<Record<string, Pull>>({});

  useEffect(() => {
    const [owner, name] = repo.split("/");
    if (!owner || !name) return;
    let cancel = false;
    setState(null);
    setPulls({});
    void botRules({ data: { owner, repo: name } })
      .then((out) => {
        if (!cancel) setState(out);
      })
      .catch(() => {
        if (!cancel) setState({ ok: false, error: "Could not read the bot rules." });
      });
    return () => {
      cancel = true;
    };
  }, [repo]);

  const note = !state
    ? "Reading the default branch…"
    : !state.ok
      ? state.error
      : state.source === "default"
        ? `No file on ${state.branch}, so the built-in rules apply. Allow this, or keep a deny, opens a pull request on ${state.branch}. A pull request cannot change the rules that judge it.`
        : state.source === "broken"
          ? (state.error ?? `The file on ${state.branch} could not be read. Writes are refused.`)
          : `From ${state.branch}. Allow this opens a pull request on ${state.branch}. A pull request cannot change the rules that judge it.`;

  const lines = state?.ok ? state.lines : [];
  const exceptions = lines.filter(isException);
  const rest = lines.filter((line) => !isException(line));
  const canChange = state?.ok === true && state.source !== "broken";

  const change = (intent: "allow" | "keep", line: Line) => {
    const [owner, name] = repo.split("/");
    if (!owner || !name || !canChange || !namedPair(line.action, line.initiator)) return;
    const key = `${line.action}:${line.initiator}`;
    setPulls((prev) => ({ ...prev, [key]: { busy: intent } }));
    void botRulePull({
      data: {
        owner,
        repo: name,
        intent,
        action: line.action as
          "reply" | "open-pr" | "push" | "fix-red" | "do-brief" | "comment" | "slack" | "sandbox",
        initiator: line.initiator as "person" | "tick" | "schedule" | "always-allow",
      },
    })
      .then((out) => {
        setPulls((prev) => ({
          ...prev,
          [key]: out.ok ? { url: out.url } : { error: out.error },
        }));
      })
      .catch(() => {
        setPulls((prev) => ({ ...prev, [key]: { error: "Could not open the pull request." } }));
      });
  };

  return (
    <details className="border-b border-border px-4 py-2">
      <summary className="cursor-pointer text-sm text-muted">
        What <span className="font-mono text-xs text-fg">{repo}</span> allows
      </summary>
      <p className="mt-2 text-xs text-pretty text-subtle">{note}</p>
      {exceptions.length > 0 && (
        <ul className="mt-2 space-y-2 pb-1">
          {exceptions.map((line) => (
            <RuleLine
              key={`${line.effect}:${line.action}:${line.initiator}`}
              line={line}
              pull={pulls[`${line.action}:${line.initiator}`]}
              keep={
                canChange &&
                state?.ok === true &&
                state.source === "default" &&
                line.effect === "deny" &&
                namedPair(line.action, line.initiator)
              }
              allow={canChange && line.effect === "deny" && namedPair(line.action, line.initiator)}
              onChange={change}
            />
          ))}
        </ul>
      )}
      {rest.length > 0 && (
        <details className="mt-1 pb-1">
          <summary className="cursor-pointer text-xs text-subtle">All rules</summary>
          <ul className="mt-2 space-y-1">
            {rest.map((line) => (
              <RuleLine
                key={`${line.effect}:${line.action}:${line.initiator}`}
                line={line}
                allow={false}
                keep={false}
              />
            ))}
          </ul>
        </details>
      )}
    </details>
  );
}

function RuleLine({
  line,
  pull,
  allow,
  keep,
  onChange,
}: {
  line: Line;
  pull?: Pull;
  allow: boolean;
  keep: boolean;
  onChange?: (intent: "allow" | "keep", line: Line) => void;
}) {
  return (
    <li className="text-sm text-pretty">
      <span className={line.effect === "deny" ? "text-warn" : "text-fg"}>
        {line.effect === "deny" ? "Denies" : "Allows"} {line.action}
      </span>
      <span className="text-muted">
        {" "}
        by {WHO[line.initiator] ?? line.initiator}. {line.why}
      </span>
      {(allow || keep) && onChange && (
        <span className="mt-1 flex flex-wrap items-center gap-1.5">
          {allow && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={Boolean(pull?.busy)}
              onClick={() => onChange("allow", line)}
            >
              {pull?.busy === "allow" ? "Opening…" : "Allow this"}
            </Button>
          )}
          {keep && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={Boolean(pull?.busy)}
              onClick={() => onChange("keep", line)}
            >
              {pull?.busy === "keep" ? "Opening…" : "Keep this deny"}
            </Button>
          )}
          {pull?.url && (
            <a
              href={pull.url}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-accent hover:underline"
            >
              Pull request
            </a>
          )}
          {pull?.error && <span className="text-xs text-warn">{pull.error}</span>}
        </span>
      )}
    </li>
  );
}

/** Allow this, or keep the deny, from a refused row. Opens a pull request on the default branch. */
export function RulePull({
  repo,
  action,
  initiator,
}: {
  repo: string;
  action: string;
  initiator: string;
}) {
  const [pull, setPull] = useState<Pull>({});
  if (!namedPair(action, initiator)) return null;
  const [owner, name] = repo.split("/");
  if (!owner || !name) return null;
  const go = (intent: "allow" | "keep") => {
    setPull({ busy: intent });
    void botRulePull({
      data: {
        owner,
        repo: name,
        intent,
        action: action as "push",
        initiator: initiator as "tick",
      },
    })
      .then((out) => setPull(out.ok ? { url: out.url } : { error: out.error }))
      .catch(() => setPull({ error: "Could not open the pull request." }));
  };
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1.5">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={Boolean(pull.busy)}
        onClick={() => go("allow")}
      >
        {pull.busy === "allow" ? "Opening…" : "Allow this"}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={Boolean(pull.busy)}
        onClick={() => go("keep")}
      >
        {pull.busy === "keep" ? "Opening…" : "Keep this deny"}
      </Button>
      {pull.url && (
        <a
          href={pull.url}
          target="_blank"
          rel="noreferrer"
          className="text-xs text-accent hover:underline"
        >
          Pull request
        </a>
      )}
      {pull.error && <span className="text-xs text-warn">{pull.error}</span>}
    </span>
  );
}
