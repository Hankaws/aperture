import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { usePrefersReducedMotion } from "@/components/site/landing/use-reduced-motion";
import { buttonVariants } from "@/components/ui/button-variants";
import { mascotFor } from "@/lib/bot/mascot";
import { cn } from "@/lib/utils";
import { MascotAvatar } from "./mascot";

type Scene = {
  id: string;
  label: string;
  chat: string;
  left: string;
  right: string;
  ask: string;
  lines: string[];
  /** Left in the box after the answer, unsent, the way a person pauses. */
  follow: string;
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
    follow: "Show the line",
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
    follow: "What else failed?",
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
    follow: "And the sandbox?",
    lines: ["Browser tests stay free.", "Tests that need Node run in your GitHub Actions."],
  },
  {
    id: "files",
    label: "Files",
    chat: "Remove the old helper",
    left: "It can change a file.",
    right: "Nothing lands before Apply.",
    ask: "Delete src/old-tax.ts.",
    follow: "Apply it",
    lines: ["Staged. That file would be removed.", "It stays until you press Apply."],
  },
];

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export function ChatPreview() {
  const reduced = usePrefersReducedMotion();
  const [sceneIndex, setSceneIndex] = useState(0);
  const [play, setPlay] = useState(0);
  const [draft, setDraft] = useState("");
  const [sent, setSent] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [reply, setReply] = useState("");
  const [follow, setFollow] = useState("");
  const scene = SCENES[sceneIndex]!;

  useEffect(() => {
    const full = scene.lines.join("\n");
    if (reduced) {
      setDraft("");
      setSent(true);
      setThinking(false);
      setReply(full);
      setFollow(scene.follow);
      return;
    }
    let cancel = false;
    setDraft("");
    setSent(false);
    setThinking(false);
    setReply("");
    setFollow("");
    void (async () => {
      for (let i = 1; i <= scene.ask.length; i++) {
        if (cancel) return;
        setDraft(scene.ask.slice(0, i));
        await wait(28);
      }
      await wait(360);
      if (cancel) return;
      setDraft("");
      setSent(true);
      setThinking(true);
      await wait(520);
      if (cancel) return;
      setThinking(false);
      for (let i = 1; i <= full.length; i++) {
        if (cancel) return;
        setReply(full.slice(0, i));
        await wait(14);
      }
      await wait(480);
      for (let i = 1; i <= scene.follow.length; i++) {
        if (cancel) return;
        setFollow(scene.follow.slice(0, i));
        await wait(34);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [scene, reduced, play]);

  const composer = sent ? follow : draft;
  const answerDone = reply.length >= scene.lines.join("\n").length && !thinking;
  const showCaret = !reduced && composer.length > 0;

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
              onClick={() => setSceneIndex(index)}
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
            <button
              type="button"
              className="mt-3 flex items-center gap-2 rounded-full border border-border px-3 py-2 text-left text-sm text-muted hover:text-fg"
              onClick={() => setPlay((n) => n + 1)}
            >
              <Plus className="size-3.5" aria-hidden />
              Play again
            </button>
            <p className="mt-5 px-2 text-xs text-subtle">Chats</p>
            <ul className="mt-1 flex flex-col gap-0.5">
              {SCENES.map((item, index) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={cn(
                      "block w-full truncate rounded-lg px-2 py-1.5 text-left text-sm",
                      index === sceneIndex ? "bg-elevated text-fg" : "text-muted hover:text-fg",
                    )}
                    aria-pressed={index === sceneIndex}
                    onClick={() => setSceneIndex(index)}
                  >
                    {item.chat}
                  </button>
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
              {reply.length > 0 && (
                <div className="flex items-start gap-2.5">
                  <MascotAvatar mascot={mascotFor("lens")} size={22} label="" />
                  <div className="min-w-0 text-sm leading-relaxed">
                    {scene.mark && reply.length > 8 && (
                      <p className="mb-2 overflow-hidden rounded-xl border border-border bg-bg px-3 py-2 font-mono text-xs">
                        <span className="text-subtle">{scene.mark.file}</span>
                        <span className="mt-1 flex gap-2">
                          <span className="text-danger">11</span>
                          <span>{scene.mark.line}</span>
                        </span>
                        <span className="mt-1 block text-danger">{scene.mark.note}</span>
                      </p>
                    )}
                    {reply.split("\n").map((line) => (
                      <p key={line} className="mt-1 first:mt-0">
                        {line}
                      </p>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="mt-4 rounded-2xl border border-border bg-bg px-4 py-3">
              <p className="min-h-6 text-sm">
                {composer ? (
                  <span className="text-fg">{composer}</span>
                ) : (
                  answerDone && <span className="text-subtle">Ask a follow-up</span>
                )}
                {showCaret && (
                  <span className="ml-px inline-block w-px animate-pulse bg-fg">|</span>
                )}
              </p>
              <div className="mt-3 flex items-center justify-between text-subtle">
                <Plus className="size-4" />
                <span
                  className={cn(
                    "grid size-7 place-items-center rounded-full",
                    composer ? "bg-fg text-bg" : "bg-elevated",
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
