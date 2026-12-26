import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { usePrefersReducedMotion } from "@/components/site/landing/use-reduced-motion";
import { buttonVariants } from "@/components/ui/button-variants";
import { mascotFor } from "@/lib/bot/mascot";
import { cn } from "@/lib/utils";
import { MascotAvatar } from "./mascot";

const BEATS = 5;

type Scene = {
  id: string;
  label: string;
  chat: string;
  left: string;
  right: string;
  ask: string;
  lines: string[];
  /** A marked line, only for the check. */
  mark?: { file: string; line: string; note: string };
};

/** What this chat really does. No picture, voice, or search tab: those are not it. */
const SCENES: Scene[] = [
  {
    id: "chat",
    label: "Chat",
    chat: "The failing test",
    left: "Ask about the change.",
    right: "It names the cause, then the smallest fix.",
    ask: "Why does the cart test fail?",
    lines: [
      "total is read on line 11 before anything sets it.",
      "Set it from the items, then assert.",
    ],
  },
  {
    id: "check",
    label: "Check",
    chat: "cart.ts",
    left: "Paste a pull request.",
    right: "Pass or fail, in the same thread.",
    ask: "Check this pull request.",
    lines: ["cart.ts:11 fails. The other checks pass.", "Nothing was merged."],
    mark: { file: "src/cart.ts", line: "const total = cart.total", note: "used before it is set" },
  },
  {
    id: "memory",
    label: "Memory",
    chat: "How we ship",
    left: "It keeps what you told it.",
    right: "The next chat starts from there.",
    ask: "What did we decide about tests?",
    lines: ["Browser tests stay free.", "Tests that need Node run in your GitHub Actions."],
  },
  {
    id: "files",
    label: "Files",
    chat: "Remove the old helper",
    left: "It can change a file.",
    right: "Nothing lands before Apply.",
    ask: "Delete src/old-tax.ts.",
    lines: ["Staged. That file would be removed.", "It stays until you press Apply."],
  },
];

function typed(text: string, beat: number): string {
  if (beat <= 0) return text.slice(0, Math.ceil(text.length * 0.45));
  return text;
}

export function ChatPreview() {
  const reduced = usePrefersReducedMotion();
  const [tick, setTick] = useState(0);
  const sceneIndex = Math.floor(tick / BEATS) % SCENES.length;
  const beat = reduced ? BEATS - 1 : tick % BEATS;
  const scene = SCENES[sceneIndex]!;

  useEffect(() => {
    if (reduced) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 900);
    return () => window.clearInterval(id);
  }, [reduced]);

  const pick = (index: number) => setTick(index * BEATS + (reduced ? BEATS - 1 : 0));

  const sent = beat >= 2;
  const thinking = beat === 2;
  const shown = scene.lines.slice(0, Math.max(0, beat - 2));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h1 className="sr-only">Your own bot</h1>
      <div
        className="flex gap-1 overflow-x-auto pb-4"
        role="tablist"
        aria-label="What the chat can do"
      >
        {SCENES.map((item, index) => {
          const on = index === sceneIndex;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`chat-scene-${item.id}`}
              aria-selected={on}
              aria-controls="chat-scene"
              className={cn(
                "shrink-0 rounded-full px-3.5 py-1.5 text-sm",
                on ? "bg-elevated text-fg" : "text-muted hover:text-fg",
              )}
              onClick={() => pick(index)}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div
        id="chat-scene"
        role="tabpanel"
        aria-labelledby={`chat-scene-${scene.id}`}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex min-h-[28rem] flex-1 overflow-hidden rounded-[28px] border border-border bg-surface">
          <aside className="hidden w-52 shrink-0 flex-col border-r border-border p-3 sm:flex">
            <div className="flex items-center gap-2 px-1 py-1">
              <MascotAvatar mascot={mascotFor("lens")} size={22} label="" />
              <span className="text-sm font-medium">Lens</span>
            </div>
            <div className="mt-3 flex items-center gap-2 rounded-full border border-border px-3 py-2 text-sm text-muted">
              <Plus className="size-3.5" aria-hidden />
              New chat
            </div>
            <p className="mt-5 px-2 text-xs text-subtle">Chats</p>
            <ul className="mt-1 flex flex-col gap-0.5">
              {SCENES.map((item, index) => (
                <li key={item.id}>
                  <span
                    className={cn(
                      "block truncate rounded-lg px-2 py-1.5 text-sm",
                      index === sceneIndex ? "bg-elevated text-fg" : "text-muted",
                    )}
                  >
                    {item.chat}
                  </span>
                </li>
              ))}
            </ul>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col px-4 py-5 sm:px-6" aria-hidden>
            <div className="flex flex-1 flex-col justify-end gap-4">
              {sent && (
                <p className="ml-auto max-w-[80%] rounded-2xl bg-elevated px-4 py-2.5 text-sm">
                  {scene.ask}
                </p>
              )}
              {thinking && (
                <p className="flex items-center gap-2 text-sm text-subtle">
                  <MascotAvatar mascot={mascotFor("lens")} size={22} label="" />
                  <span className="tracking-widest">···</span>
                </p>
              )}
              {shown.length > 0 && (
                <div className="flex items-start gap-2.5">
                  <MascotAvatar mascot={mascotFor("lens")} size={22} label="" />
                  <div className="min-w-0 text-sm leading-relaxed">
                    {scene.mark && beat >= 3 && (
                      <p className="mb-2 overflow-hidden rounded-xl border border-border bg-bg px-3 py-2 font-mono text-xs">
                        <span className="text-subtle">{scene.mark.file}</span>
                        <span className="mt-1 flex gap-2">
                          <span className="text-danger">11</span>
                          <span>{scene.mark.line}</span>
                        </span>
                        <span className="mt-1 block text-danger">{scene.mark.note}</span>
                      </p>
                    )}
                    {shown.map((line) => (
                      <p key={line} className="mt-1 first:mt-0">
                        {line}
                      </p>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="mt-4 rounded-2xl border border-border bg-bg px-4 py-3">
              <p className="min-h-6 text-sm text-muted">
                {sent ? "Ask a follow-up" : typed(scene.ask, beat)}
                {!sent && !reduced && (
                  <span className="ml-0.5 inline-block w-px animate-pulse bg-fg">|</span>
                )}
              </p>
              <div className="mt-3 flex items-center justify-between text-subtle">
                <Plus className="size-4" />
                <span
                  className={cn(
                    "grid size-7 place-items-center rounded-full",
                    sent ? "bg-elevated" : "bg-fg text-bg",
                  )}
                >
                  ↑
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-1 text-sm text-muted sm:flex-row sm:items-start sm:justify-between">
          <p>{scene.left}</p>
          <p className="sm:max-w-sm sm:text-right">{scene.right}</p>
        </div>
      </div>

      <p className="mt-6 text-sm text-muted">
        Name it, give it a face, and ask it anything.{" "}
        <Link to="/login" search={{ next: "/chat" }} className={buttonVariants({ size: "sm" })}>
          Sign in
        </Link>
      </p>
    </div>
  );
}
