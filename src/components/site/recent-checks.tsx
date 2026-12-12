import { recentLabel, type Recent } from "@/lib/github/recent-checks";
import { cn } from "@/lib/utils";

const DOT: Record<Recent["verdict"], string> = {
  red: "bg-danger",
  look: "bg-warn",
  clear: "bg-ok",
};

const SAID: Record<Recent["verdict"], string> = {
  red: "red",
  look: "worth a look",
  clear: "nothing red",
};

/** The pull requests checked in this browser, newest first: one tap opens a check again. */
export function RecentChecks({
  list,
  onOpen,
  onClear,
}: {
  list: readonly Recent[];
  onOpen: (pr: string) => void;
  onClear: () => void;
}) {
  return (
    <section className="mt-6" aria-labelledby="recent-checks" data-recent-checks>
      <div className="flex items-center justify-between gap-3">
        <h2 id="recent-checks" className="text-xs font-medium tracking-wide text-subtle uppercase">
          Your recent checks
        </h2>
        <button
          type="button"
          onClick={onClear}
          className="min-h-8 rounded-md px-2 text-xs text-subtle hover:text-fg"
        >
          Clear
        </button>
      </div>
      <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
        {list.map((item) => (
          <li key={item.pr}>
            <button
              type="button"
              onClick={() => onOpen(item.pr)}
              className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left hover:bg-elevated"
              data-recent={item.pr}
            >
              <RecentLine item={item} />
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-subtle">Kept in this browser only.</p>
    </section>
  );
}

/** One recent check as it reads in a list: a dot for how it went, the title, owner/repo#number. */
export function RecentLine({ item }: { item: Recent }) {
  return (
    <>
      <span className={cn("size-2 shrink-0 rounded-full", DOT[item.verdict])} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-fg">{item.title || recentLabel(item.pr)}</span>
        <span className="block truncate font-mono text-xs text-subtle">
          {recentLabel(item.pr)}
          <span className="sr-only">, {SAID[item.verdict]}</span>
        </span>
      </span>
    </>
  );
}
