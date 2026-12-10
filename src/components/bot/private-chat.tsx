import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  ArrowUp,
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleX,
  Copy,
  Eye,
  EyeOff,
  LoaderCircle,
  Lock,
  Pencil,
  RefreshCw,
  Square,
  Trash2,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Textarea } from "@/components/ui/textarea";
import { Inline, type OpenRef } from "@/components/ide/md-preview";
import { CHAT_LIMITS, type ChatTurn } from "@/lib/bot/chat";
import {
  KEEP,
  droppedBy,
  loadChat,
  mergeChats,
  rewindTo,
  saveChat,
  showVersion,
  withVersion,
  type Entry,
  type Versions,
} from "@/lib/bot/chat-saved";
import { getBearerToken } from "@/lib/auth/client";
import { loadPrivateChat, savePrivateChat } from "@/lib/bot/private-chat.api";
import { replyFollowUps } from "@/lib/bot/follow-ups";
import { joinDraft } from "@/lib/bot/voice";
import type { AgentImage } from "@/lib/agent/images";
import { turnWithNote } from "@/lib/bot/attachments";
import {
  EDITOR_LIMITS,
  EDITOR_SUGGESTIONS,
  peekLine,
  replyComposer,
  replyReads,
  type EditorPeek,
} from "@/lib/bot/editor-context";
import type { EditorBridge } from "@/lib/bot/summon-store";
import {
  IDLE_COMPOSER,
  handoffView,
  type ComposerStatus,
  type HandoffView,
} from "@/lib/bot/composer-status";
import { AttachButton, AttachTray, SentAttachments } from "./attach-ui";
import { attachedNames, NOTHING_ATTACHED, useAttachments, type Attached } from "./use-attachments";
import {
  DEFAULT_BOT_NAME,
  FIRST_CHAT,
  greetingFor,
  localChatKey,
  titleOf,
  type ChatMeta,
  type MyBot,
} from "@/lib/bot/my-bot";
import { liveText, streamPrivateChat } from "@/lib/bot/private-chat-stream";
import {
  ACTIONS,
  PRIVATE_SUGGESTIONS,
  replyActions,
  replyBlocks,
  type ReplyAction,
} from "@/lib/bot/private-chat";
import { cn } from "@/lib/utils";
import { BotAvatar } from "./bot-avatar";
import { FollowUps } from "./follow-ups";
import { MascotAvatar } from "./mascot";
import { Typing } from "./typing";
import { useTour } from "./use-tour";
import { MemoryOffer, MemoryPanel } from "./memory-ui";
import { useMemory } from "./use-memory";
import { useLocalBot } from "./use-my-bot";
import { useVoice } from "./use-voice";
import { VoiceButton } from "./voice-button";

const THINKING = ["Thinking it through", "Working it out", "Putting it into words"];

const id = () => Math.random().toString(36).slice(2, 10);

/** The person's last message before entry `at`: what "Try again" sends. */
function askedBefore(entries: Entry[], at: number): string | null {
  for (let i = at - 1; i >= 0; i--) if (entries[i]!.role === "user") return entries[i]!.text;
  return null;
}

/**
 * A private chat with Aperture Bot, like Grok: anything, with no repository
 * and no GitHub. Answers come from the person's model; nothing is posted
 * anywhere. Kept on the account, so every device shows the same, and in this
 * browser too, so it shows before the account answers.
 */
export function PrivateChat({
  className,
  lead,
  actions,
  onNavigate,
  onReply,
  shown = true,
  chat = FIRST_CHAT,
  bot: given,
  page = false,
  firstName = null,
  onSaved,
  editor = null,
  peek = null,
  summoned = false,
  composer: following = IDLE_COMPOSER,
}: {
  className?: string;
  /** Before the header's name: the team view's back button, on a phone. */
  lead?: ReactNode;
  /** At the header's end: a bubble's minimize button. */
  actions?: ReactNode;
  /** A reply's button was followed: a bubble puts its window away, to show the page. */
  onNavigate?: () => void;
  /** An answer came: a minimized bubble shows it, as a messenger does. */
  onReply?: (text: string) => void;
  /** On screen: false while its bubble is minimized, the chat carrying on unseen. */
  shown?: boolean;
  /** Which of the person's conversations (`my-bot.ts`); the first, the private chat as it was. */
  chat?: string;
  /** The person's own bot, named and with its face; left out, as this browser knows it; null: Aperture Bot. */
  bot?: MyBot | null;
  /** The chat page, as Grok's: a greeting and the box in the middle until something is asked. */
  page?: boolean;
  /** Whom the page greets. */
  firstName?: string | null;
  /** The conversation was kept: for the list of chats. */
  onSaved?: (meta: ChatMeta) => void;
  /** Summoned in the editor: what it shows goes with each message, and Composer takes changes. */
  editor?: EditorBridge | null;
  /** Which file and lines the editor shows, for the line under the box. */
  peek?: EditorPeek | null;
  /** Over a page (Ctrl/⌘+J): named, and a new chat in place of clearing this one. */
  summoned?: boolean;
  /** In the editor: what Composer is doing, to follow a change the bot handed it. */
  composer?: ComposerStatus;
}) {
  const known = useLocalBot();
  const bot = given === undefined ? known : given;
  const LOCAL_KEY = localChatKey(chat);
  const name = bot?.name ?? DEFAULT_BOT_NAME;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  /** One of the person's messages being edited, to ask again from there. */
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  /** The answer as it is being written; null when none is. */
  const [live, setLive] = useState<string | null>(null);
  /** Stops the answer being written. */
  const stopper = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  /** What was typed before the microphone was pressed: what is said goes after it. */
  const typedBefore = useRef("");
  /** Pictures and text files for the next message (`attachments.ts`). */
  const att = useAttachments();
  /** The pictures each message of this visit was sent with, to show them in it. */
  const [sentPictures, setSentPictures] = useState<Record<string, AgentImage[]>>({});
  /** What the newest message was sent with: Regenerate sends it again. */
  const lastAttached = useRef<Attached>(NOTHING_ATTACHED);
  const voice = useVoice((spoken) => setDraft(joinDraft(typedBefore.current, spoken)));
  /** The conversation as it is now, for code that runs after an await. */
  const latest = useRef<Entry[]>([]);
  const memory = useMemory();
  /** Lines each reply offered to remember, by the reply's id: this visit only. */
  const [offers, setOffers] = useState<Record<string, string[]>>({});
  const [memoryOpen, setMemoryOpen] = useState(false);
  /** In the editor: whether what it shows goes with the next message. */
  const [seeing, setSeeing] = useState(true);
  /** The files it is reading before it answers; null when it is not. */
  const [reading, setReading] = useState<string[] | null>(null);
  /** Changes this visit handed to Composer, by the reply that did: followed until Apply. */
  const [handoffs, setHandoffs] = useState<Record<string, Handoff>>({});
  const composerNow = useRef(following);
  composerNow.current = following;
  const kept = memory.memories.filter((m) => m.status === "kept").length;

  const show = (next: Entry[]) => {
    latest.current = next;
    setEntries(next);
  };

  useEffect(() => {
    let cancel = false;
    const local = loadChat(LOCAL_KEY);
    const opened = new Set(local.map((e) => e.id));
    show(local);
    void loadPrivateChat({ data: { chat } })
      .then((kept) => {
        if (cancel || !kept.ok) return;
        if (kept.updatedAt === null) {
          // Never kept on the account: this browser's copy goes up.
          if (latest.current.length > 0)
            void savePrivateChat({ data: { chat, entries: latest.current.slice(-KEEP) } }).catch(
              () => {},
            );
          return;
        }
        // The account's copy wins (even an empty, cleared one); what was just said is kept.
        const merged = mergeChats(kept.entries, latest.current, opened);
        show(merged);
        saveChat(LOCAL_KEY, merged);
        if (merged.length > kept.entries.length)
          void savePrivateChat({ data: { chat, entries: merged } }).catch(() => {});
      })
      .catch(() => {
        // Offline: this browser's copy stands.
      });
    return () => {
      cancel = true;
    };
    // One conversation a mount: a page that shows another remounts it (a `key`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (shown) end.current?.scrollIntoView({ block: "nearest" });
  }, [entries.length, busy, live, shown]);

  // Leaving (a bubble closed for good, another page): an answer still being written stops.
  useEffect(() => () => stopper.current?.abort(), []);

  const update = (next: Entry[]) => {
    show(next);
    saveChat(LOCAL_KEY, next);
    void savePrivateChat({ data: { chat, entries: next.slice(-KEEP) } }).catch(() => {});
    const title = titleOf(next);
    if (title) onSaved?.({ id: chat, title, updatedAt: new Date().toISOString() });
  };

  async function send(text: string) {
    const said = text.trim();
    if ((!said && !att.any) || busy || att.busy) return;
    voice.cancel();
    const attached = att.take();
    const names = attachedNames(attached);
    const entry: Entry = {
      id: id(),
      role: "user",
      text: said,
      ...(names.length > 0 ? { files: names } : {}),
    };
    if (attached.images.length > 0)
      setSentPictures((now) => ({ ...now, [entry.id]: attached.images }));
    lastAttached.current = attached;
    const asked: Entry[] = [...latest.current, entry];
    update(asked);
    setDraft("");
    await ask(asked, attached);
  }

  /** The last answer, written again: the same question asked once more, the old answer kept as a version. */
  async function regenerate() {
    const last = latest.current.at(-1);
    if (busy || last?.role !== "assistant") return;
    const rest = latest.current.slice(0, -1);
    update(rest);
    await ask(rest, lastAttached.current, [last]);
  }

  /** Another version of what follows entry `at`: an earlier question and its answers, or an earlier answer. */
  function showOther(at: number, index: number) {
    if (busy) return;
    setEditing(null);
    update(showVersion(latest.current, at, index));
  }

  /**
   * Back to one of the person's messages, said again as edited: what came after it is put aside as
   * an earlier version (`rewindTo`), here and on the account, and it is answered afresh.
   */
  async function askAgainFrom(messageId: string, text: string) {
    if (busy) return;
    const next = rewindTo(latest.current, messageId, text, id());
    if (!next) return;
    setEditing(null);
    lastAttached.current = NOTHING_ATTACHED;
    update(next);
    await ask(next);
  }

  const stop = useCallback(() => stopper.current?.abort(), []);

  /** Hands a change to Composer, and follows it from the replies Composer has now. */
  function handOff(replyId: string, instruction: string) {
    if (!editor) return;
    const since = composerNow.current.replies;
    editor.toComposer(instruction);
    setHandoffs((now) => ({ ...now, [replyId]: { since, ended: null, at: Date.now() } }));
  }

  /** The newest hand-off is the one Composer is on; an older one only says it went. */
  const liveHandoff = Object.entries(handoffs).sort((a, b) => b[1].at - a[1].at)[0]?.[0] ?? null;

  /**
   * Asks for the answer to the conversation as it stands, and shows it as it is written. `replacing`
   * is an answer being written again: it is kept as a version of the new one, or put back if none comes.
   */
  async function ask(
    conversation: Entry[],
    attached: Attached = NOTHING_ATTACHED,
    replacing: Entry[] = [],
  ) {
    setBusy(true);
    setLive("");
    const control = new AbortController();
    stopper.current = control;
    // The server reads the newest turns, each clipped: send no more than it takes.
    const turns: ChatTurn[] = conversation
      .filter((e) => !(e.role === "assistant" && e.error))
      .slice(-CHAT_LIMITS.turns)
      // Its suggestions of what to ask next were for the person, not the model.
      .map((e) => ({
        role: e.role,
        // What came with a message is said in a note: only the newest message carries it whole.
        text: (e.role === "assistant"
          ? replyFollowUps(e.text).text
          : turnWithNote(e.text, e.files)
        ).slice(0, CHAT_LIMITS.turnChars),
      }));
    let raw = "";
    // In the editor: what it shows now, with this message only.
    let context = editor && seeing ? await editor.context().catch(() => null) : null;
    /** The files it asked to read for this answer, as the project names them. */
    const asked: string[] = [];
    let out: Awaited<ReturnType<typeof streamPrivateChat>>;
    for (let round = 0; ; round++) {
      raw = "";
      out = await streamPrivateChat(turns, {
        onText: (piece) => {
          raw += piece;
          setLive(liveText(raw));
        },
        signal: control.signal,
        bearer: getBearerToken(),
        botName: bot?.name,
        images: attached.images,
        files: attached.files,
        ...(context ? { editor: context } : {}),
      });
      // It asked to read files: the editor sends them, and the same question goes again.
      const wants = out.ok && context && editor ? replyReads(out.reply).paths : [];
      const fresh = wants.filter((p) => !asked.includes(p));
      if (fresh.length === 0 || round >= EDITOR_LIMITS.readRounds || control.signal.aborted) break;
      asked.push(...fresh);
      setReading(fresh);
      setLive("");
      const next = await editor!.context(asked).catch(() => null);
      if (!next) break;
      context = next;
    }
    setReading(null);
    stopper.current = null;
    const looked = context?.extra.filter((f) => f.why === "asked").map((f) => f.path) ?? [];
    let reply: Entry | null;
    if (out.ok) {
      // Asked to read once too often: what it said, without the asking.
      const said = replyReads(out.reply).text || "I could not settle that from the files I read.";
      reply = {
        id: id(),
        role: "assistant",
        text: said,
        ...(looked.length > 0 ? { looked } : {}),
      };
      if (out.memories.length > 0) {
        memory.add(out.memories);
        const replyId = reply.id;
        setOffers((now) => ({ ...now, [replyId]: out.memories.map((m) => m.id) }));
      }
    } else if (out.stopped) {
      // Stopped: what was written so far stays, as it was on screen.
      const sofar = liveText(raw);
      reply = sofar ? { id: id(), role: "assistant", text: sofar } : null;
    } else reply = { id: id(), role: "assistant", text: out.error, error: true };
    setLive(null);
    setBusy(false);
    if (!reply && replacing.length > 0) update([...latest.current, ...replacing]);
    if (reply) {
      const now = latest.current;
      update(
        replacing.length > 0
          ? withVersion([...now, ...replacing], now.length, [reply])
          : [...now, reply],
      );
      if (!reply.error) onReply?.(reply.text);
      // Told to change the code: the job goes to Composer at once, and this panel follows it.
      const instruction =
        editor && !reply.error ? replyComposer(replyFollowUps(reply.text).text).instruction : null;
      if (editor && instruction) handOff(reply.id, instruction);
    }
    requestAnimationFrame(() => box.current?.focus());
  }

  const suggestions = (
    <div className="mt-6 flex flex-wrap justify-center gap-2">
      {(editor ? EDITOR_SUGGESTIONS : PRIVATE_SUGGESTIONS).map((s) => (
        <button
          key={s}
          type="button"
          onClick={() => {
            // A whole question is asked as it is, as is anything for the editor; the rest are a start to finish.
            if (s.endsWith("?") || editor) {
              void send(s);
              return;
            }
            setDraft(`${s}: `);
            requestAnimationFrame(() => box.current?.focus());
          }}
          className="min-h-9 rounded-full border border-border px-3.5 text-sm text-muted transition-colors hover:border-fg/30 hover:text-fg"
        >
          {s}
        </button>
      ))}
    </div>
  );
  /** The chat page with nothing asked yet: a greeting, and the box in the middle, as Grok's. */
  const empty = page && entries.length === 0 && !busy;
  const composer = (
    <form
      className={cn(
        empty ? "w-full" : summoned ? "px-3 pt-2 pb-3" : "border-t border-border px-3 py-3",
      )}
      onSubmit={(event) => {
        event.preventDefault();
        void send(draft);
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        void att.attach([...event.dataTransfer.files]);
      }}
    >
      <div className="mx-auto w-full max-w-3xl">
        <div
          className={cn(
            "border border-border bg-elevated focus-within:ring-2 focus-within:ring-accent/40",
            empty
              ? "rounded-3xl p-1 shadow-lg"
              : summoned
                ? "rounded-3xl shadow-sm"
                : "rounded-2xl",
          )}
        >
          <AttachTray att={att} />
          <div className={cn("flex items-end gap-2", empty ? "p-1.5" : "p-1.5")}>
            <AttachButton att={att} disabled={busy} />
            <Textarea
              ref={box}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send(draft);
                }
              }}
              onPaste={(event) => {
                const pasted = [...event.clipboardData.files];
                if (pasted.length === 0) return;
                event.preventDefault();
                void att.attach(pasted);
              }}
              rows={1}
              maxLength={CHAT_LIMITS.turnChars}
              placeholder={
                voice.listening ? "Listening…" : page ? `Ask ${name} anything` : `Message ${name}`
              }
              aria-label={`Message to ${name}`}
              className={cn(
                "max-h-40 border-0 bg-transparent focus-visible:ring-0",
                empty ? "min-h-14 text-base" : "min-h-10",
              )}
            />
            <VoiceButton
              voice={voice}
              disabled={busy}
              onStart={() => {
                typedBefore.current = draft;
              }}
            />
            {busy ? (
              <Button
                type="button"
                size="icon"
                variant="outline"
                onClick={stop}
                aria-label="Stop the answer"
                title="Stop"
                className="shrink-0 rounded-full"
              >
                <Square className="size-3.5 fill-current" />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon"
                disabled={att.busy || (!draft.trim() && !att.any)}
                aria-label="Send"
                className="shrink-0 rounded-full"
              >
                <ArrowUp className="size-4" />
              </Button>
            )}
          </div>
        </div>
        {att.error || voice.error ? (
          <p className="mt-2 px-1 text-xs text-danger" role="alert">
            {att.error ?? voice.error}
          </p>
        ) : editor ? (
          <button
            type="button"
            onClick={() => setSeeing((v) => !v)}
            aria-pressed={seeing}
            title={
              seeing
                ? "The open file, your selection and its problems go with each message. Click to stop sending them."
                : "Click to send the open file, your selection and its problems with each message."
            }
            className="mt-1.5 inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-md px-1 text-xs text-subtle hover:text-fg"
          >
            {seeing ? (
              <Eye className="size-3.5 shrink-0 text-accent" aria-hidden />
            ) : (
              <EyeOff className="size-3.5 shrink-0" aria-hidden />
            )}
            <span className="truncate">
              {seeing
                ? peek
                  ? peekLine(peek)
                  : "Sees what the editor has open"
                : "Not looking at the editor"}
            </span>
          </button>
        ) : (
          <p className="mt-2 px-1 text-xs text-subtle">
            Uses your model key from Settings. Enter sends, Shift+Enter adds a line.
          </p>
        )}
      </div>
    </form>
  );

  return (
    <section
      className={cn("relative flex h-full min-h-0 flex-col", className)}
      aria-label={`Private chat with ${name}`}
    >
      <div className="flex min-h-14 items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          {lead}
          <Face bot={bot} size="sm" working={busy} />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">
              {page || bot || summoned ? name : "Private chat"}
            </p>
            <p className="flex items-center gap-1 truncate text-xs text-subtle">
              <Lock className="size-3 shrink-0" aria-hidden />
              {editor && peek
                ? `In the editor, on ${peek.project}`
                : summoned
                  ? "Private. Nothing is posted anywhere."
                  : "Just you and the bot. Nothing is posted anywhere."}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {memory.available && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setMemoryOpen((v) => !v)}
              aria-pressed={memoryOpen}
              aria-label={`Memory: ${kept} ${kept === 1 ? "thing" : "things"} remembered`}
              title={`What ${name} remembers about you`}
            >
              <Brain className="size-4" />
              {kept > 0 && <span className="text-xs tabular-nums">{kept}</span>}
            </Button>
          )}
          {/* On the chat page, a chat is deleted from the list of chats instead. */}
          {entries.length > 0 && !page && !summoned && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => update([])}
              disabled={busy}
              aria-label="Clear the chat"
              title="Clear the chat"
            >
              <Trash2 className="size-4" />
            </Button>
          )}
          {actions}
        </div>
      </div>

      {memoryOpen && <MemoryPanel store={memory} onClose={() => setMemoryOpen(false)} />}

      <div className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
        <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-5">
          {/* In the editor, the code comes first: the editor says what is missing itself. */}
          {!empty && !editor && !(summoned && entries.length === 0 && !busy) && (
            <WelcomeTour onNavigate={onNavigate} />
          )}
          {empty && (
            <div className="flex min-h-[min(60dvh,32rem)] flex-col items-center justify-center py-6 text-center">
              <Face bot={bot} size="xl" />
              <h1 className="mt-5 text-2xl font-medium tracking-tight text-balance sm:text-3xl">
                {greetingFor(new Date().getHours())}
                {firstName ? `, ${firstName}` : ""}.
              </h1>
              <p className="mt-1.5 text-pretty text-muted">
                I&apos;m {name}. What&apos;s on your mind?
              </p>
              <div className="mt-7 w-full max-w-2xl text-left">{composer}</div>
              {suggestions}
              {/* Someone new: getting set up, under the greeting rather than over it. */}
              <div className="mt-10 w-full max-w-2xl text-left">
                <WelcomeTour onNavigate={onNavigate} />
              </div>
            </div>
          )}
          {entries.length === 0 && !busy && !page && (
            <div className="flex flex-col items-center px-2 py-6 text-center">
              <Face bot={bot} size="lg" />
              <p className="mt-4 text-lg font-medium text-balance">
                {editor
                  ? `What should we do in ${peek?.project ?? "your project"}?`
                  : summoned
                    ? `${greetingFor(new Date().getHours())}. How can I help?`
                    : "Ask me anything."}
              </p>
              <p className="mt-1 max-w-md text-sm text-pretty text-muted">
                {editor
                  ? "I see your open file and the whole project. Ask about the code, or tell me what to change: I have Composer do it and check it, and you press Apply."
                  : "Questions, writing, planning, code. This chat is yours alone: it belongs to no repository, and nothing here reaches GitHub."}
              </p>
              {suggestions}
              {/* Over a page, someone new gets set up under the greeting, as on the chat page. */}
              {summoned && !editor && (
                <div className="mt-8 w-full max-w-2xl text-left">
                  <WelcomeTour onNavigate={onNavigate} />
                </div>
              )}
            </div>
          )}

          {entries.map((entry, at) =>
            entry.role === "user" ? (
              <div key={entry.id} className="group flex flex-col items-end gap-1.5">
                <SentAttachments pictures={sentPictures[entry.id]} names={entry.files} />
                {editing?.id === entry.id ? (
                  <EditMessage
                    text={editing.text}
                    dropped={droppedBy(entries, entry.id)}
                    hadFiles={(entry.files?.length ?? 0) > 0}
                    onChange={(text) => setEditing({ id: entry.id, text })}
                    onCancel={() => setEditing(null)}
                    onSend={() => void askAgainFrom(entry.id, editing.text)}
                  />
                ) : (
                  <>
                    {entry.text && (
                      <p className="max-w-[85%] rounded-2xl rounded-br-md bg-accent/15 px-4 py-2.5 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
                        {entry.text}
                      </p>
                    )}
                    {(entry.versions || (entry.text && !busy)) && (
                      <div className="flex items-center gap-1">
                        {entry.versions && (
                          <VersionSwitch
                            versions={entry.versions}
                            disabled={busy}
                            what="question"
                            onShow={(index) => showOther(at, index)}
                          />
                        )}
                        {entry.text && !busy && (
                          <button
                            type="button"
                            onClick={() => setEditing({ id: entry.id, text: entry.text })}
                            className="inline-flex min-h-6 items-center gap-1 rounded-md px-1.5 text-xs text-subtle opacity-0 transition-opacity group-hover:opacity-100 hover:text-fg focus-visible:opacity-100 pointer-coarse:opacity-100"
                            aria-label="Edit this message and ask again from here"
                            title="Edit and ask again from here"
                            data-edit-message
                          >
                            <Pencil className="size-3" aria-hidden />
                            Edit
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div key={entry.id} className="flex gap-3">
                <Face bot={bot} size="sm" className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  {entry.error ? (
                    <div className="space-y-2">
                      <p className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
                        {entry.text}{" "}
                        {/key|endpoint|Settings/i.test(entry.text) && (
                          <Link to="/settings" search={{ tab: "models" }} className="underline">
                            Open Settings
                          </Link>
                        )}
                      </p>
                      {entry.versions && (
                        <VersionSwitch
                          versions={entry.versions}
                          disabled={busy}
                          what="answer"
                          onShow={(index) => showOther(at, index)}
                        />
                      )}
                      {askedBefore(entries, at) && (
                        <button
                          type="button"
                          onClick={() => {
                            const again = askedBefore(entries, at);
                            if (again) void send(again);
                          }}
                          className="min-h-6 text-xs font-medium text-accent hover:underline"
                        >
                          Try again
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {entry.looked && entry.looked.length > 0 && (
                        <p className="truncate text-xs text-subtle" title={entry.looked.join("\n")}>
                          Read {entry.looked.join(" · ")}
                        </p>
                      )}
                      <Reply
                        text={entry.text}
                        onNavigate={onNavigate}
                        onComposer={
                          editor ? (instruction) => handOff(entry.id, instruction) : undefined
                        }
                        openRef={editor?.open}
                        handoff={
                          editor && handoffs[entry.id]
                            ? {
                                live: entry.id === liveHandoff,
                                view: handoffView(
                                  following,
                                  handoffs[entry.id]!.since,
                                  handoffs[entry.id]!.ended,
                                ),
                                onApply: () => {
                                  if (editor.apply())
                                    setHandoffs((now) => ({
                                      ...now,
                                      [entry.id]: { ...now[entry.id]!, ended: "applied" },
                                    }));
                                  else editor.showComposer();
                                },
                                onDiscard: () => {
                                  editor.discard();
                                  setHandoffs((now) => ({
                                    ...now,
                                    [entry.id]: { ...now[entry.id]!, ended: "discarded" },
                                  }));
                                },
                                onShow: editor.showComposer,
                              }
                            : undefined
                        }
                      />
                      {offers[entry.id]?.map((offerId) => (
                        <MemoryOffer key={offerId} id={offerId} store={memory} />
                      ))}
                      <ReplyTools
                        text={entry.text}
                        onRegenerate={
                          at === entries.length - 1 && !busy ? () => void regenerate() : undefined
                        }
                        versions={
                          entry.versions && (
                            <VersionSwitch
                              versions={entry.versions}
                              disabled={busy}
                              what="answer"
                              onShow={(index) => showOther(at, index)}
                            />
                          )
                        }
                      />
                      {at === entries.length - 1 && !busy && (
                        <FollowUps
                          asks={replyFollowUps(entry.text).asks}
                          onAsk={(ask) => void send(ask)}
                        />
                      )}
                    </div>
                  )}
                </div>
              </div>
            ),
          )}

          {busy &&
            (live && !reading ? (
              <div className="flex gap-3">
                <Face bot={bot} size="sm" working className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  <Reply text={live} onNavigate={onNavigate} writing />
                </div>
              </div>
            ) : (
              <Typing
                name={name}
                avatar={<Face bot={bot} size="sm" working />}
                phrases={
                  reading
                    ? [`Reading ${reading.map((p) => p.split("/").pop()).join(", ")}`]
                    : THINKING
                }
              />
            ))}
          <div ref={end} />
        </div>
      </div>

      {!empty && composer}
    </section>
  );
}

/**
 * One of the person's messages, open to change: sending it takes the conversation back to it and
 * asks again from there, as Grok and ChatGPT do, keeping what was there as an earlier version. Enter sends, Shift+Enter is a new line, Escape
 * leaves it as it was.
 */
function EditMessage({
  text,
  dropped,
  hadFiles,
  onChange,
  onCancel,
  onSend,
}: {
  text: string;
  /** How many messages after it are put aside, kept as the earlier version. */
  dropped: number;
  /** It came with pictures or files, which are not sent again. */
  hadFiles: boolean;
  onChange: (text: string) => void;
  onCancel: () => void;
  onSend: () => void;
}) {
  const ready = text.trim().length > 0;
  return (
    <form
      className="w-full max-w-[85%] rounded-2xl border border-border bg-elevated p-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onSend();
      }}
      data-edit-form
    >
      <Textarea
        autoFocus
        value={text}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (ready) onSend();
          }
        }}
        rows={Math.min(8, Math.max(2, text.split("\n").length))}
        aria-label="Your message, edited"
        className="min-h-0 resize-none border-0 bg-transparent px-2 py-1.5 text-sm shadow-none focus-visible:ring-0"
      />
      <div className="mt-1 flex flex-wrap items-center justify-end gap-2 px-1">
        <p className="mr-auto text-xs text-pretty text-subtle">
          {dropped === 0
            ? "Asks this instead. The earlier one is kept: the arrows go back to it."
            : `Asks this instead. The earlier one and the ${dropped === 1 ? "message" : `${dropped} messages`} after it are kept: the arrows go back to them.`}
          {hadFiles && " What it came with is not sent again."}
        </p>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!ready}>
          Send
        </Button>
      </div>
    </form>
  );
}

/**
 * Getting someone new set up (`tour.ts`): three steps, each with its button,
 * ticking themselves off from the account. It goes when all are done, or when
 * the person hides it.
 */
function WelcomeTour({ onNavigate }: { onNavigate?: () => void }) {
  const tour = useTour();
  if (!tour.show || !tour.progress) return null;
  const { done, total, next } = tour.progress;
  return (
    <section
      aria-label="Get set up"
      className="rounded-2xl border border-border bg-elevated/40 p-3.5 sm:p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">
          Get set up{" "}
          <span className="font-normal text-subtle">
            · {done} of {total} done
          </span>
        </p>
        <button
          type="button"
          onClick={tour.hide}
          className="min-h-6 px-1 text-xs text-subtle hover:text-fg"
        >
          Hide
        </button>
      </div>
      <div
        className="mt-2 h-1 overflow-hidden rounded-full bg-border"
        role="progressbar"
        aria-label="Steps done"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-500"
          style={{ width: `${(done / total) * 100}%` }}
        />
      </div>
      <ol className="mt-3 space-y-3">
        {tour.steps.map((step, i) => (
          <li key={step.id} className="flex items-start gap-3">
            <span
              className={cn(
                "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs font-medium",
                step.done ? "bg-ok/15 text-ok" : "bg-elevated text-muted ring-1 ring-border",
              )}
              aria-hidden
            >
              {step.done ? <Check className="size-3.5" /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={cn("text-sm", step.done && "text-subtle line-through")}>
                {step.title}
                {step.done && <span className="sr-only"> (done)</span>}
              </p>
              {!step.done && <p className="text-xs text-pretty text-muted">{step.why}</p>}
              {!step.done && (
                <div className="mt-2">
                  <ActionLink
                    action={{ id: step.id, label: ACTIONS[step.id] }}
                    onNavigate={onNavigate}
                    primary={step.id === next?.id}
                  />
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Reply({
  text,
  onNavigate,
  onComposer,
  openRef,
  handoff,
  writing = false,
}: {
  text: string;
  onNavigate?: () => void;
  /** In the editor: a change the reply proposes goes to Composer. */
  onComposer?: (instruction: string) => void;
  /** In the editor: the places in the code it names open there. */
  openRef?: OpenRef;
  /** The change it handed Composer this visit, followed to Apply. */
  handoff?: HandoffControls;
  /** Still being written: a caret at its end, and its buttons once it is done. */
  writing?: boolean;
}) {
  const { text: said, instruction } = replyComposer(replyReads(replyFollowUps(text).text).text);
  const { text: shown, actions } = replyActions(said);
  return (
    <div
      className={cn(
        "space-y-2 text-sm leading-relaxed [overflow-wrap:anywhere]",
        writing && "reply-writing",
      )}
    >
      {replyBlocks(shown).map((block, i) =>
        block.type === "ul" || block.type === "ol" ? (
          (() => {
            const List = block.type === "ol" ? "ol" : "ul";
            return (
              <List
                key={i}
                start={block.type === "ol" ? block.start : undefined}
                className={cn("space-y-1 pl-5", block.type === "ol" ? "list-decimal" : "list-disc")}
              >
                {block.items.map((item, j) => (
                  <li key={j}>
                    <Inline text={item} openRef={openRef} />
                  </li>
                ))}
              </List>
            );
          })()
        ) : block.type === "code" ? (
          <pre
            key={i}
            className="overflow-x-auto rounded-lg border border-border bg-elevated p-3 font-mono text-xs"
          >
            {block.text}
          </pre>
        ) : block.type === "quote" ? (
          <blockquote key={i} className="border-l-2 border-border pl-3 text-muted">
            <Inline text={block.text} openRef={openRef} />
          </blockquote>
        ) : (
          <p key={i} className={block.type === "h" ? "font-medium" : undefined}>
            <Inline text={block.text} openRef={openRef} />
          </p>
        ),
      )}
      {!writing && instruction && onComposer && (
        <ComposerHandoff instruction={instruction} onComposer={onComposer} handoff={handoff} />
      )}
      {!writing && actions.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1">
          {actions.map((action) => (
            <ActionLink key={action.id} action={action} onNavigate={onNavigate} />
          ))}
        </div>
      )}
    </div>
  );
}

/** A change handed to Composer this visit: when, and from which of Composer's replies on. */
type Handoff = { since: number; ended: "applied" | "discarded" | null; at: number };

type HandoffControls = {
  /** The newest hand-off, which Composer is on now. */
  live: boolean;
  view: HandoffView;
  onApply: () => void;
  onDiscard: () => void;
  onShow: () => void;
};

const STEP_ICON = {
  done: <Check className="size-3.5 text-ok" aria-hidden />,
  active: <LoaderCircle className="size-3.5 animate-spin text-accent" aria-hidden />,
  todo: <Circle className="size-3 text-subtle" aria-hidden />,
  failed: <CircleX className="size-3.5 text-danger" aria-hidden />,
} as const;

/**
 * A change the bot handed Composer: what Composer was asked, and the change
 * followed step by step until the person applies or discards it, here,
 * without leaving the bot. A reply from an earlier visit offers to hand it
 * over again.
 */
function ComposerHandoff({
  instruction,
  onComposer,
  handoff,
}: {
  instruction: string;
  onComposer: (instruction: string) => void;
  handoff?: HandoffControls;
}) {
  if (!handoff || !handoff.live) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-elevated/40 px-3 py-2.5">
        <Wand2 className="size-3.5 shrink-0 text-accent" aria-hidden />
        <p className="min-w-0 flex-1 text-xs text-muted">
          <span className="font-medium text-fg">
            {handoff ? "Handed to Composer:" : "For Composer:"}
          </span>{" "}
          {instruction}
        </p>
        <Button
          size="sm"
          variant="outline"
          className="h-7 gap-1.5"
          onClick={() => onComposer(instruction)}
        >
          {handoff ? "Do it again" : "Have Composer do it"}
        </Button>
      </div>
    );
  }
  const { view } = handoff;
  const ghost = "h-8 text-xs";
  return (
    <section
      aria-label="The change, in Composer"
      className={cn(
        "rounded-2xl border p-3.5",
        view.stage === "failed" || view.stage === "blocked"
          ? "border-danger/30 bg-danger/5"
          : view.stage === "ready"
            ? "border-ok/30 bg-ok/5"
            : "border-border bg-elevated/40",
      )}
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-accent/10 text-accent">
          <Wand2 className="size-3.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-pretty" aria-live="polite">
            {view.title}
          </p>
          <p className="mt-0.5 text-xs text-pretty text-muted">{instruction}</p>
        </div>
      </div>
      <ol className="mt-3 space-y-1.5 pl-1">
        {view.steps.map((step) => (
          <li key={step.label} className="flex items-center gap-2 text-xs">
            <span className="grid size-4 shrink-0 place-items-center">
              {/* The last step waits on the person, not on Composer: a dot, not a spinner. */}
              {step.state === "active" && step.label === "Your Apply" ? (
                <span className="size-2 animate-pulse rounded-full bg-accent" aria-hidden />
              ) : (
                STEP_ICON[step.state]
              )}
            </span>
            <span
              className={cn(
                step.state === "todo"
                  ? "text-subtle"
                  : step.state === "failed"
                    ? "text-danger"
                    : "text-fg",
              )}
            >
              {step.label}
            </span>
            <span className="sr-only">
              {step.state === "done"
                ? "(done)"
                : step.state === "active"
                  ? "(now)"
                  : step.state === "failed"
                    ? "(failed)"
                    : ""}
            </span>
          </li>
        ))}
      </ol>
      {view.stage !== "applied" && view.stage !== "discarded" && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {view.stage === "ready" && (
            <Button size="sm" className="h-8 gap-1.5" onClick={handoff.onApply}>
              <Check className="size-3.5" aria-hidden />
              Apply
            </Button>
          )}
          {view.stage === "failed" && (
            <Button size="sm" className="h-8" onClick={() => onComposer(instruction)}>
              Try again
            </Button>
          )}
          {view.stage === "blocked" && /key|Settings/i.test(view.title) && (
            <Link
              to="/settings"
              search={{ tab: "models" }}
              className={cn(buttonVariants({ size: "sm" }), "h-8")}
            >
              Open Settings
            </Link>
          )}
          <Button
            size="sm"
            variant={view.stage === "notes" ? "default" : "ghost"}
            className={ghost}
            onClick={handoff.onShow}
          >
            {view.stage === "notes" ? "Read the notes in Composer" : "Show in Composer"}
          </Button>
          {(view.stage === "ready" || view.stage === "failed" || view.stage === "notes") && (
            <Button size="sm" variant="ghost" className={ghost} onClick={handoff.onDiscard}>
              Discard
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

/** A place on the site a reply points to, as a button that goes there. */
function ActionLink({
  action,
  onNavigate,
  primary = false,
}: {
  action: ReplyAction;
  onNavigate?: () => void;
  /** The one to press next: a solid button. */
  primary?: boolean;
}) {
  const className = cn(
    buttonVariants({ variant: primary ? "default" : "outline", size: "sm" }),
    "gap-1.5",
  );
  const label = (
    <>
      {action.label}
      <ArrowRight className="size-3.5" aria-hidden />
    </>
  );
  const props = { className, onClick: onNavigate };
  switch (action.id) {
    case "model-key":
      return (
        <Link to="/settings" search={{ tab: "models" }} {...props}>
          {label}
        </Link>
      );
    case "github":
      return (
        <Link to="/settings" search={{ tab: "plan" }} {...props}>
          {label}
        </Link>
      );
    case "new-bot":
      return (
        <Link to="/bot" {...props}>
          {label}
        </Link>
      );
    case "editor":
      return (
        <Link to="/app" {...props}>
          {label}
        </Link>
      );
    case "check":
      return (
        <Link to="/bot" search={{ tab: "check" }} {...props}>
          {label}
        </Link>
      );
    case "pricing":
      return (
        <Link to="/pricing" {...props}>
          {label}
        </Link>
      );
  }
}

/** Under an answer: copy it, and for the last one, have it written again. */
/**
 * "‹ 2 / 3 ›" where an edit or a new answer left versions: each arrow shows the one before or after,
 * with what followed it then.
 */
function VersionSwitch({
  versions,
  disabled,
  what,
  onShow,
}: {
  versions: Versions;
  disabled: boolean;
  /** What the versions are of, for the arrows' names. */
  what: "question" | "answer";
  onShow: (index: number) => void;
}) {
  const count = versions.others.length + 1;
  const at = versions.at;
  const arrow =
    "grid size-7 place-items-center rounded-md text-subtle hover:bg-elevated hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent";
  return (
    <div className="inline-flex items-center text-xs text-subtle tabular-nums" data-versions>
      <button
        type="button"
        className={arrow}
        disabled={disabled || at === 0}
        onClick={() => onShow(at - 1)}
        aria-label={`Earlier ${what}`}
        title={`Earlier ${what}`}
      >
        <ChevronLeft className="size-3.5" aria-hidden />
      </button>
      <span aria-live="polite">
        {at + 1} / {count}
      </span>
      <button
        type="button"
        className={arrow}
        disabled={disabled || at === count - 1}
        onClick={() => onShow(at + 1)}
        aria-label={`Later ${what}`}
        title={`Later ${what}`}
      >
        <ChevronRight className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

function ReplyTools({
  text,
  onRegenerate,
  versions,
}: {
  text: string;
  onRegenerate?: () => void;
  /** Its other versions, when it was written again. */
  versions?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const tool =
    "inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 text-xs text-subtle hover:bg-elevated hover:text-fg";
  return (
    <div className="-ml-1.5 flex items-center gap-0.5">
      {versions}
      <button
        type="button"
        className={tool}
        onClick={() => {
          void navigator.clipboard
            ?.writeText(replyActions(replyComposer(replyFollowUps(text).text).text).text)
            .then(() => setCopied(true))
            .catch(() => {});
        }}
        aria-label={copied ? "Copied" : "Copy the answer"}
        title="Copy"
      >
        {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
        {copied && <span>Copied</span>}
      </button>
      {onRegenerate && (
        <button
          type="button"
          className={tool}
          onClick={onRegenerate}
          aria-label="Write the answer again"
          title="Regenerate"
        >
          <RefreshCw className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/** The bot's face: the one its person chose, or Aperture Bot's own. */
function Face({
  bot,
  size,
  working = false,
  className,
}: {
  bot: MyBot | null;
  size: "sm" | "lg" | "xl";
  working?: boolean;
  className?: string;
}) {
  if (!bot)
    return <BotAvatar size={size === "sm" ? "sm" : "lg"} working={working} className={className} />;
  return (
    <MascotAvatar
      mascot={bot.mascot}
      mood={working ? "thinking" : "idle"}
      size={size === "sm" ? 28 : size === "lg" ? 56 : 80}
      label={bot.name}
      className={className}
    />
  );
}
