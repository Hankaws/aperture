import { useEffect, useState } from "react";
import { botRules } from "@/lib/github/bot";

type Line = { effect: "deny" | "allow"; action: string; initiator: string; why: string };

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
 */
export function BotRules({ repo }: { repo: string }) {
  const [state, setState] = useState<
    | { ok: true; source: string; branch: string; error: string | null; lines: Line[] }
    | { ok: false; error: string }
    | null
  >(null);

  useEffect(() => {
    const [owner, name] = repo.split("/");
    if (!owner || !name) return;
    let cancel = false;
    setState(null);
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
        ? `No file on ${state.branch}, so the built-in rules apply.`
        : state.source === "broken"
          ? (state.error ?? `The file on ${state.branch} could not be read. Writes are refused.`)
          : `From ${state.branch}.`;

  return (
    <details className="border-b border-border px-4 py-2">
      <summary className="cursor-pointer text-sm text-muted">
        What <span className="font-mono text-xs text-fg">{repo}</span> allows
      </summary>
      <p className="mt-2 text-xs text-pretty text-subtle">{note}</p>
      {state?.ok && state.lines.length > 0 && (
        <ul className="mt-2 space-y-1 pb-1">
          {state.lines.map((line) => (
            <li key={`${line.effect}:${line.action}:${line.initiator}`} className="text-sm text-pretty">
              <span className={line.effect === "deny" ? "text-warn" : "text-fg"}>
                {line.effect === "deny" ? "Denies" : "Allows"} {line.action}
              </span>
              <span className="text-muted">
                {" "}
                by {WHO[line.initiator] ?? line.initiator}. {line.why}
              </span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
