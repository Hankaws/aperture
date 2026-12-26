import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowUp,
  Brain,
  Check,
  Circle,
  CornerDownRight,
  GitPullRequest,
  LoaderCircle,
  Lock,
  Mic,
  Plus,
  Volume2,
} from "lucide-react";
import { usePrefersReducedMotion } from "@/components/site/landing/use-reduced-motion";
import { buttonVariants } from "@/components/ui/button-variants";
import { mascotFor } from "@/lib/bot/mascot";
import { cn } from "@/lib/utils";
import { MascotAvatar } from "./mascot";

type Kind = "chat" | "check" | "memory" | "composer" | "backup" | "voice" | "file" | "bot";

type Scene = {
  id: Kind;
  label: string;
  chat: string;
  left: string;
  right: string;
  ask: string;
  follow: string;
  lines: string[];
};

/** Real parts of this chat. Nothing here is a picture, a web search, or a second agent. */
const SCENES: Scene[] = [
  {
    id: "chat",
    label: "Chat",
    chat: "The failing test",
    left: "Start with a question.",
    right: "Leave with the cause, and the smallest fix.",
    ask: "Why does the cart test fail?",
    follow: "Show the line",
    lines: [
      "Two things, and the second is the one that fails.",
      "The test reads cart.total.",
      "Nothing sets it before line 11.",
      "Set it from the items, then assert.",
    ],
  },
  {
    id: "check",
    label: "Check",
    chat: "cart.ts",
    left: "Paste a pull request.",
    right: "The card, the failing line, and the verdict.",
    ask: "Check github.com/acme/shop/pull/482",
    follow: "What else failed?",
    lines: [
      "cart.ts:11 fails. total is used before it is set.",
      "Types, imports, and the preview pass.",
      "Nothing was merged.",
    ],
  },
  {
    id: "memory",
    label: "Memory",
    chat: "How we ship",
    left: "It asks before it keeps something.",
    right: "What you keep sits in the column on the right.",
    ask: "What did we decide about tests?",
    follow: "And the sandbox?",
    lines: [
      "Browser tests stay free.",
      "Tests that need Node run in your GitHub Actions, or in the hosted sandbox on Pro.",
    ],
  },
  {
    id: "composer",
    label: "Composer",
    chat: "Remove the old helper",
    left: "It can change a file.",
    right: "The checks run, then it waits for Apply.",
    ask: "Delete src/old-tax.ts.",
    follow: "Apply it",
    lines: ["Handed to Composer.", "src/old-tax.ts would be removed."],
  },
  {
    id: "backup",
    label: "Backup key",
    chat: "The model is down",
    left: "When the model you chose is down.",
    right: "The same chat can go to another key you saved.",
    ask: "Why does the cart test fail?",
    follow: "Try again",
    lines: ["The model is not answering. It is overloaded."],
  },
  {
    id: "voice",
    label: "Voice",
    chat: "Said, not typed",
    left: "Press the microphone.",
    right: "What you say lands in the box, then it answers.",
    ask: "Why does the cart test fail?",
    follow: "And the fix?",
    lines: [
      "You said it. total is read before anything sets it.",
      "Set it from the items, then assert.",
    ],
  },
  {
    id: "file",
    label: "Open file",
    chat: "cart.ts is open",
    left: "It sees the file you have open.",
    right: "Ask about the code without pasting it.",
    ask: "What is wrong on this line?",
    follow: "Change it",
    lines: ["Line 11 reads cart.total.", "Nothing in this file sets it first."],
  },
  {
    id: "bot",
    label: "Bot",
    chat: "Open the fix",
    left: "A bot can do the work on GitHub.",
    right: "It opens a pull request only when the checks are clear.",
    ask: "Fix the cart total and open a pull request.",
    follow: "Show the diff",
    lines: ["Agent Check is clear.", "Opened pull request #490."],
  },
];

const STEPS = [
  "Handed to Composer",
  "Make the change",
  "Check it: parses, imports, types, preview, tests",
  "Your Apply",
] as const;

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

function stageOf(reply: string, full: string): number {
  if (!full || reply.length < full.length) {
    const p = full ? reply.length / full.length : 0;
    if (p < 0.34) return 0;
    if (p < 0.7) return 1;
    return 2;
  }
  return 3;
}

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
  const full = scene.lines.join("\n");
  const done = sent && !thinking && reply.length >= full.length;

  useEffect(() => {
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
        await wait(22);
      }
      await wait(320);
      if (cancel) return;
      setDraft("");
      setSent(true);
      setThinking(true);
      await wait(480);
      if (cancel) return;
      setThinking(false);
      for (let i = 1; i <= full.length; i++) {
        if (cancel) return;
        setReply(full.slice(0, i));
        await wait(12);
      }
      await wait(420);
      for (let i = 1; i <= scene.follow.length; i++) {
        if (cancel) return;
        setFollow(scene.follow.slice(0, i));
        await wait(30);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [scene, full, reduced, play]);

  const composer = sent ? follow : draft;
  const showCaret = !reduced && composer.length > 0;
  const listening = scene.id === "voice" && !sent && draft.length > 0;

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
        <div className="@container flex min-h-[34rem] flex-1 overflow-hidden rounded-[28px] border border-border bg-surface">
          <aside className="hidden w-52 shrink-0 flex-col border-r border-border p-3 @md:flex">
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
            <ul className="mt-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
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
            <div className="mt-3 flex items-center gap-2 px-1 text-sm text-muted">
              <span className="grid size-6 place-items-center rounded-full bg-elevated text-xs text-fg">
                Y
              </span>
              You
            </div>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col bg-bg" aria-hidden>
            <div className="flex min-h-14 items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <MascotAvatar mascot={mascotFor("lens")} size={28} label="" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">Lens</p>
                  <p className="flex items-center gap-1 truncate text-xs text-subtle">
                    <Lock className="size-3 shrink-0" aria-hidden />
                    Just you and the bot. Nothing is posted anywhere.
                  </p>
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted">
                <Brain className="size-4" aria-hidden />2
              </span>
            </div>
            <div className="flex min-h-0 flex-1 flex-col justify-end gap-4 overflow-hidden px-4 py-5 sm:px-6">
              {scene.id === "file" && (
                <p className="mr-auto rounded-full border border-border px-3 py-1 font-mono text-xs text-muted">
                  Open · src/cart.ts
                </p>
              )}
              {sent && (
                <div className="ml-auto flex w-full max-w-[85%] flex-col items-end gap-2">
                  {scene.id === "check" && <PullStub />}
                  <p className="max-w-[min(32rem,85%)] rounded-2xl border border-border bg-surface px-4 py-3 text-sm leading-relaxed shadow-sm">
                    {scene.ask}
                  </p>
                </div>
              )}
              {thinking && (
                <p className="flex items-center gap-2 text-sm text-subtle">
                  <MascotAvatar mascot={mascotFor("lens")} size={22} label="" />
                  Thinking it through
                </p>
              )}
              {reply.length > 0 && (
                <div className="flex items-start gap-2.5">
                  <MascotAvatar mascot={mascotFor("lens")} size={22} label="" />
                  <div className="min-w-0 flex-1 text-sm leading-relaxed">
                    <Reply scene={scene.id} reply={reply} done={done} />
                  </div>
                </div>
              )}
            </div>
            <div className="px-3 pb-3 sm:px-4">
              <div className="rounded-3xl border border-border bg-surface shadow-sm">
                <div className="flex items-end gap-2 p-1.5">
                  <span className="grid size-9 shrink-0 place-items-center text-muted">
                    <Plus className="size-4" />
                  </span>
                  <p className="min-h-10 flex-1 py-2 text-sm">
                    {composer ? (
                      <span className="text-fg">{composer}</span>
                    ) : listening ? (
                      <span className="text-subtle">Listening…</span>
                    ) : (
                      done && <span className="text-subtle">Message Lens</span>
                    )}
                    {showCaret && (
                      <span className="ml-px inline-block w-px animate-pulse bg-fg">|</span>
                    )}
                  </p>
                  <span
                    className={cn(
                      "grid size-9 shrink-0 place-items-center rounded-full",
                      listening ? "bg-danger/15 text-danger ring-2 ring-danger/40" : "text-muted",
                    )}
                  >
                    <Mic className="size-4" />
                  </span>
                  <span
                    className={cn(
                      "grid size-9 shrink-0 place-items-center rounded-full",
                      composer
                        ? "bg-primary text-primary-fg"
                        : "bg-primary text-primary-fg opacity-40",
                    )}
                  >
                    <ArrowUp className="size-4" />
                  </span>
                </div>
              </div>
              <p className="mt-2 px-1 text-xs text-subtle">
                Uses your model key from Settings. Enter sends, Shift+Enter adds a line.
              </p>
            </div>
          </div>

          {scene.id === "memory" && done && (
            <aside className="hidden w-64 shrink-0 flex-col border-l border-border @4xl:flex">
              <div className="flex items-center gap-1.5 border-b border-border px-4 py-3 text-sm font-medium">
                <Brain className="size-4" aria-hidden />
                Memory
              </div>
              <div className="flex flex-col gap-4 px-4 py-4 text-sm">
                <div>
                  <p className="text-xs tracking-[0.14em] text-subtle uppercase">Waiting for you</p>
                  <p className="mt-2 leading-relaxed">
                    Tests that need Node run in GitHub Actions.
                  </p>
                  <div className="mt-2 flex gap-2 text-xs">
                    <span className="rounded-md bg-fg px-2 py-1 text-bg">Keep</span>
                    <span className="rounded-md border border-border px-2 py-1 text-muted">
                      Forget
                    </span>
                  </div>
                </div>
                <div>
                  <p className="text-xs tracking-[0.14em] text-subtle uppercase">Remembered · 2</p>
                  <p className="mt-2 text-muted">The cart total comes from the items.</p>
                  <p className="mt-2 text-muted">Nothing lands before Apply.</p>
                </div>
              </div>
            </aside>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-1 text-sm text-muted sm:flex-row sm:items-start sm:justify-between">
          <p>{scene.left}</p>
          <p className="sm:max-w-md sm:text-right">{scene.right}</p>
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

function PullStub() {
  return (
    <div className="w-full rounded-2xl border border-border bg-bg px-3.5 py-3 text-left shadow-sm">
      <p className="flex items-center gap-1.5 text-xs text-muted">
        <GitPullRequest className="size-3.5" aria-hidden />
        Open · #482
      </p>
      <p className="mt-1 text-sm font-medium">Fix the cart total</p>
      <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-subtle">
        <span className="font-mono">acme/shop</span>
        <span>Copilot</span>
        <span>
          <span className="text-ok">+18</span> <span className="text-danger">−4</span>
        </span>
      </p>
    </div>
  );
}

function Reply({ scene, reply, done }: { scene: Kind; reply: string; done: boolean }) {
  const lines = reply.split("\n").filter((line) => line.length > 0);
  if (scene === "chat") {
    return (
      <>
        <p>{lines[0]}</p>
        {lines.slice(1, 3).map((line) => (
          <p key={line} className="mt-1">
            · {line}
          </p>
        ))}
        {lines[3] && <p className="mt-2">{lines[3]}</p>}
        {done && (
          <>
            <p className="mt-3 inline-flex items-center gap-1 text-xs text-subtle">
              <Volume2 className="size-3.5" aria-hidden />
              Read aloud
            </p>
            <div className="mt-2 flex flex-col items-start gap-1.5">
              {["Show the line", "Write the assertion"].map((ask) => (
                <span
                  key={ask}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-muted"
                >
                  <CornerDownRight className="size-3.5" aria-hidden />
                  {ask}
                </span>
              ))}
            </div>
          </>
        )}
      </>
    );
  }
  if (scene === "check") {
    return (
      <>
        {lines[0] && (
          <p className="mb-2 overflow-hidden rounded-xl border border-border bg-bg px-3 py-2 font-mono text-xs">
            <span className="text-subtle">src/cart.ts</span>
            <span className="mt-1 flex gap-2">
              <span className="text-danger">11</span>
              <span>const total = cart.total</span>
            </span>
            <span className="mt-1 block text-danger">used before it is set</span>
          </p>
        )}
        {lines.map((line) => (
          <p key={line} className="mt-1 first:mt-0">
            {line}
          </p>
        ))}
      </>
    );
  }
  if (scene === "composer") {
    const at = stageOf(reply, SCENES.find((s) => s.id === "composer")!.lines.join("\n"));
    return (
      <>
        {lines.map((line) => (
          <p key={line} className="mt-1 first:mt-0">
            {line}
          </p>
        ))}
        <div className="mt-3 rounded-2xl border border-ok/30 bg-ok/5 p-3.5">
          <p className="text-sm font-medium">
            {at === 3
              ? "Ready: 1 file changed and checked, safe to apply."
              : "Working in Composer."}
          </p>
          <p className="mt-0.5 text-xs text-muted">Delete src/old-tax.ts.</p>
          <ol className="mt-3 space-y-1.5">
            {STEPS.map((label, i) => (
              <li key={label} className="flex items-center gap-2 text-xs">
                <span className="grid size-4 place-items-center">
                  {i < at ? (
                    <Check className="size-3.5 text-ok" aria-hidden />
                  ) : i === at ? (
                    at === 3 ? (
                      <span className="size-2 rounded-full bg-accent" />
                    ) : (
                      <LoaderCircle
                        className="size-3.5 motion-safe:animate-spin text-accent"
                        aria-hidden
                      />
                    )
                  ) : (
                    <Circle className="size-3 text-subtle" aria-hidden />
                  )}
                </span>
                <span className={i > at ? "text-subtle" : "text-fg"}>{label}</span>
              </li>
            ))}
          </ol>
          {at === 3 && (
            <span className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-fg">
              <Check className="size-3.5" aria-hidden />
              Apply
            </span>
          )}
        </div>
      </>
    );
  }
  if (scene === "backup") {
    return (
      <div className="space-y-2">
        <div className="rounded-xl border border-border bg-elevated/40 px-3 py-2.5">
          <p>{lines[0]}</p>
        </div>
        {done && (
          <>
            <div className="flex flex-wrap gap-2 text-xs font-medium">
              <span className="inline-flex h-8 items-center rounded-md border border-border px-3">
                Try again
              </span>
              <span className="inline-flex h-8 items-center rounded-md border border-border px-3">
                Ask the other key this time
              </span>
            </div>
            <p className="text-xs text-muted">
              Asking the other key sends this chat there, on the key you saved. Nothing goes there
              until you press it.
            </p>
          </>
        )}
      </div>
    );
  }
  if (scene === "bot") {
    return (
      <>
        {lines.map((line) => (
          <p key={line} className="mt-1 first:mt-0">
            {line}
          </p>
        ))}
        {done && (
          <div className="mt-3 rounded-2xl border border-border bg-bg px-3.5 py-3">
            <p className="flex items-center gap-1.5 text-xs text-muted">
              <GitPullRequest className="size-3.5" aria-hidden />
              Open · #490
            </p>
            <p className="mt-1 text-sm font-medium">Set the cart total</p>
            <p className="mt-1 text-xs text-subtle">A red check would have stopped it.</p>
          </div>
        )}
      </>
    );
  }
  return (
    <>
      {lines.map((line) => (
        <p key={line} className="mt-1 first:mt-0">
          {line}
        </p>
      ))}
      {scene === "voice" && done && (
        <p className="mt-3 inline-flex items-center gap-1 text-xs text-subtle">
          <Volume2 className="size-3.5" aria-hidden />
          Read aloud
        </p>
      )}
      {scene === "memory" && done && (
        <p className="mt-3 text-xs text-subtle @4xl:hidden">
          Memory would open on the right: one thing waiting, two remembered.
        </p>
      )}
    </>
  );
}
