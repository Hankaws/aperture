import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { parseMarkdown } from "@/lib/workspace/md-preview";
import { refLabel, splitRefs, type CodeRef } from "@/lib/bot/code-refs";

/** Opens a place in the code an answer names; null when the project has no such file. */
export type OpenRef = (ref: CodeRef) => (() => void) | null;

const REF_LINK = "rounded-sm text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent";

/** Plain text, with the places in the code it names as links, where `openRef` can open them. */
function withRefs(text: string, key: number, openRef?: OpenRef): ReactNode {
  if (!openRef) return <span key={key}>{text}</span>;
  return (
    <span key={key}>
      {splitRefs(text).map((part, j) => {
        if (typeof part === "string") return part;
        const open = openRef(part);
        return open ? (
          <button key={j} type="button" onClick={open} aria-label={refLabel(part)} title={refLabel(part)} className={REF_LINK}>
            {part.raw}
          </button>
        ) : (
          part.raw
        );
      })}
    </span>
  );
}

export function Inline({ text, openRef }: { text: string; openRef?: OpenRef }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith("**") && part.endsWith("**")) {
          return <strong key={i}>{part.slice(2, -2)}</strong>;
        }
        if (part.startsWith("*") && part.endsWith("*")) {
          return <em key={i}>{part.slice(1, -1)}</em>;
        }
        if (part.startsWith("`") && part.endsWith("`")) {
          // `src/store.ts:32` on its own: the code is the link.
          const only = openRef ? splitRefs(part.slice(1, -1)) : [];
          const ref = only.length === 1 && typeof only[0] !== "string" ? only[0]! : null;
          const open = ref ? openRef!(ref) : null;
          if (ref && open)
            return (
              <button key={i} type="button" onClick={open} aria-label={refLabel(ref)} title={refLabel(ref)} className="rounded-sm bg-elevated px-1 font-mono text-[12px] text-accent hover:underline">
                {part.slice(1, -1)}
              </button>
            );
          return (
            <code key={i} className="rounded-sm bg-elevated px-1 font-mono text-[12px]">
              {part.slice(1, -1)}
            </code>
          );
        }
        const link = /^\[([^\]]+)\]\((https?:[^)]+)\)$/.exec(part);
        if (link) {
          return (
            <a key={i} href={link[2]} className="text-accent underline-offset-2 hover:underline" target="_blank" rel="noreferrer">
              {link[1]}
            </a>
          );
        }
        return withRefs(part, i, openRef);
      })}
    </>
  );
}

export function MarkdownPreview({ text }: { text: string }) {
  const blocks = parseMarkdown(text);
  if (blocks.length === 0) {
    return <p className="px-6 py-8 text-sm text-subtle">Empty markdown.</p>;
  }
  return (
    <div className="aperture-scroll h-full overflow-auto px-6 py-4">
      {blocks.map((block, i) => {
        if (block.type === "h") {
          const Tag = block.level === 1 ? "h1" : block.level === 2 ? "h2" : "h3";
          return (
            <Tag
              key={i}
              className={
                block.level === 1
                  ? "mb-3 text-lg font-semibold text-fg"
                  : block.level === 2
                    ? "mb-2 mt-4 text-base font-semibold text-fg"
                    : "mb-2 mt-3 text-sm font-semibold text-fg"
              }
            >
              <Inline text={block.text} />
            </Tag>
          );
        }
        if (block.type === "ul") {
          return (
            <ul key={i} className="mb-3 list-disc space-y-1 pl-5 text-sm text-fg">
              {block.items.map((item, j) => (
                <li key={j}>
                  <Inline text={item} />
                </li>
              ))}
            </ul>
          );
        }
        if (block.type === "code") {
          return <CodeBlock key={i} text={block.text} />;
        }
        if (block.type === "quote") {
          return (
            <blockquote key={i} className="mb-3 border-l-2 border-accent pl-3 text-sm text-muted">
              <Inline text={block.text} />
            </blockquote>
          );
        }
        return (
          <p key={i} className="mb-3 text-sm leading-relaxed text-fg">
            <Inline text={block.text} />
          </p>
        );
      })}
    </div>
  );
}

/** A code block in a chat or a markdown file, with a copy control. */
export function CodeBlock({ text, className }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={cn("grok-code group relative mb-3", className)}>
      <button
        type="button"
        aria-label={copied ? "Copied" : "Copy code"}
        onClick={() => {
          void navigator.clipboard.writeText(text).then(
            () => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1200);
            },
            () => {},
          );
        }}
        className="absolute top-2 right-2 inline-flex h-7 items-center gap-1 rounded-md border border-[#262626] bg-[#171717] px-2 text-[11px] text-[#8E8E93] opacity-100 hover:text-[#F5F5F5] sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
      >
        {copied ? <Check className="size-3" aria-hidden /> : <Copy className="size-3" aria-hidden />}
        {copied ? "Copied" : "Copy"}
      </button>
      <pre className="aperture-scroll overflow-auto rounded-xl border border-[#262626] bg-[#171717] p-3 pr-16 text-[12px] leading-5 text-[#F5F5F5]">
        {text}
      </pre>
    </div>
  );
}

function cn(...parts: Array<string | undefined>) {
  return parts.filter(Boolean).join(" ");
}
