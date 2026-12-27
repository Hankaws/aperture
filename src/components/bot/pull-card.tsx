import { useEffect, useState, type ReactNode } from "react";
import { GitPullRequest } from "lucide-react";
import { pullCardFacts, type PullCard } from "@/lib/github/pull-card.api";
import { pullUrl, splitPullMentions, type PullLink } from "@/lib/github/pull-link";

const STATE = { open: "Open", closed: "Closed", merged: "Merged" } as const;

/** A pasted pull request, as a card: title, status, repository, author, and the lines. */
export function PullCardView({ link }: { link: PullLink }) {
  const url = pullUrl(link);
  const [card, setCard] = useState<PullCard | null | "wait">("wait");
  useEffect(() => {
    let live = true;
    pullCardFacts({ data: { url } })
      .then((got) => {
        if (live) setCard(got);
      })
      .catch(() => {
        if (live) setCard(null);
      });
    return () => {
      live = false;
    };
  }, [url]);
  const facts = card === "wait" ? null : card;
  const href = facts?.url ?? url;
  const state = facts?.state ? STATE[facts.state] : "Pull request";
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="my-2 block rounded-2xl border border-border bg-surface px-3.5 py-3 text-left no-underline shadow-sm hover:border-fg/30"
    >
      <span className="flex items-center gap-1.5 text-xs text-muted">
        <GitPullRequest className="size-3.5 shrink-0" aria-hidden />
        {state} · #{link.number}
      </span>
      <span className="mt-1 block text-sm font-medium text-fg">
        {facts?.title ?? `${link.owner}/${link.repo}`}
      </span>
      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-subtle">
        <span className="font-mono">
          {facts ? `${facts.owner}/${facts.repo}` : `${link.owner}/${link.repo}`}
        </span>
        {facts?.author && <span>{facts.author}</span>}
        {facts && facts.additions !== null && facts.deletions !== null && (
          <span>
            <span className="text-ok">+{facts.additions}</span>{" "}
            <span className="text-danger">−{facts.deletions}</span>
          </span>
        )}
      </span>
    </a>
  );
}

/**
 * Text, with each pasted pull request link as a card. Without one, the text
 * is rendered as it was, so a paragraph stays a paragraph.
 */
export function Mentioned({
  text,
  paragraph = false,
  className,
  render,
}: {
  text: string;
  paragraph?: boolean;
  className?: string;
  render: (text: string) => ReactNode;
}) {
  const parts = splitPullMentions(text);
  const card = parts.some((part) => typeof part !== "string");
  const body = parts.map((part, i) =>
    typeof part === "string" ? (
      part.trim() ? (
        <span key={i}>{render(part)}</span>
      ) : null
    ) : (
      <PullCardView key={`${part.owner}/${part.repo}#${part.number}`} link={part} />
    ),
  );
  if (!card) {
    return paragraph ? <p className={className}>{render(text)}</p> : <>{render(text)}</>;
  }
  return <div className={className}>{body}</div>;
}
