import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLatest } from "@/lib/use-keyed-async";
import { PrivacyChoice } from "@/lib/security/privacy-choice";
import {
  ArrowUp,
  Check,
  CircleDot,
  Clock,
  GitPullRequest,
  Loader2,
  Pencil,
  Send,
  ShieldCheck,
  Square,
  TextQuote,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AddToChat } from "@/components/bot/add-to-chat";
import { Mentioned } from "@/components/bot/pull-card";
import { SpeakButton } from "@/components/bot/speak-button";
import { Inline } from "@/components/ide/md-preview";
import {
  askBot,
  botChat,
  type BotChatEvent,
  type BotChatReply,
  type BotSetup,
} from "@/lib/github/bot";
import { replyFollowUps } from "@/lib/bot/follow-ups";
import { liveText } from "@/lib/bot/private-chat-stream";
import { cutOffLine } from "@/lib/agent/send-error";
import { joinDraft } from "@/lib/bot/voice";
import { turnWithNote } from "@/lib/bot/attachments";
import { errorText } from "@/lib/bot/error-text";
import type { AgentImage } from "@/lib/agent/images";
import { CHAT_LIMITS, type ChatTurn } from "@/lib/bot/chat";
import {
  cardAsk,
  expired,
  isCheckCard,
  sendsItself,
  withFiles,
  withRefs,
  type FileRef,
  type Thread,
} from "@/lib/bot/cards";
import {
  KEEP,
  chatKey,
  clearSavedChat,
  droppedBy,
  loadChat,
  mergeChats,
  rewindTo,
  saveChat,
  showVersion,
  type Card,
  type Entry,
  type Sent,
} from "@/lib/bot/chat-saved";
import { type MascotMood } from "@/lib/bot/mascot";
import type { BotProfile } from "@/lib/bot/team";
import { reportEntry, reportsDue, taskFor } from "@/lib/bot/reports";
import { loadBotChat, saveBotChat } from "@/lib/bot/team.api";
import type { BotTask } from "@/lib/bot/tasks";
import type { ProviderId } from "@/lib/billing/plans";
import { parseMarkdown } from "@/lib/workspace/md-preview";
import { cn } from "@/lib/utils";
import { TaskCard } from "./bot-console";
import { followEnd } from "./follow-end";
import { FollowUps } from "./follow-ups";
import { Typing } from "./typing";
import { useQuote } from "./use-quote";
import { useVoice } from "./use-voice";
import { AttachTray, ComposerMenu, SentAttachments } from "./attach-ui";
import { ChatError } from "./chat-error";
import { attachedNames, NOTHING_ATTACHED, useAttachments, type Attached } from "./use-attachments";
import { EditMessage, VersionSwitch } from "./chat-edit";
import { ChatExportMenu } from "./chat-export-menu";
import { VoiceButton } from "./voice-button";
import { MascotAvatar } from "./mascot";
import { MemoryOffer } from "./memory-ui";
import { useMemory } from "./use-memory";

const SUGGESTIONS = [
  "What's broken right now?",
  "Summarise the open issues",
  "How did your recent tasks go?",
  "Fix the newest bug report",
];

/** What the status says while a bot answers. The name stays on the header. */
const THINKING = [
  "Thinking it through",
  "Reading the repository",
  "Looking at open pull requests",
  "Checking what changed",
];

/** The person's last message before entry `at`: what a suggestion answers. */
function askedBefore(entries: Entry[], at: number): string | null {
  for (let i = at - 1; i >= 0; i--) if (entries[i]!.role === "user") return entries[i]!.text;
  return null;
}

/** What the model reads back of an answer: its text, and what became of each task it proposed. */
function turnText(entry: Entry): string {
  // What came with a message is said in a note: only the newest carries it whole.
  if (entry.role === "user") return turnWithNote(entry.text, entry.files);
  // Its suggestions of what to ask next were for the person, not the model.
  const text = replyFollowUps(entry.text).text;
  if (!entry.cards?.length) return text;
  const cards = entry.cards.map((c) => {
    const where = c.number ? `#${c.number}` : `a new issue "${c.title ?? c.task.split("\n")[0]}"`;
    const fate = c.sent ? `sent as #${c.sent.number}` : c.dismissed ? "dismissed" : "not sent yet";
    return `- Proposed on ${where}: ${c.task} (${fate})`;
  });
  return `${text}\n\n${cards.join("\n")}`;
}

const id = () => Math.random().toString(36).slice(2, 10);

/**
 * The conversation with one bot of the team about its repository: the room's
 * header (`lead` on the left, `actions` on the right), the thread, and the
 * composer. `intro` sits under the greeting until the conversation starts.
 */
export function BotChat({
  bot,
  setup,
  tasks,
  now,
  mood,
  lead,
  actions,
  intro,
  notice,
  onSent,
  onChange,
  onEditRule,
  onReply,
  shown = true,
  answerWith,
  kept = true,
  hint,
  suggestions = SUGGESTIONS,
}: {
  bot: BotProfile;
  setup: BotSetup;
  tasks: BotTask[];
  now: number;
  /** What the bot is doing on GitHub; thinking while it answers here. */
  mood: MascotMood;
  lead: ReactNode;
  actions?: ReactNode;
  intro?: ReactNode;
  /** Shown under the header on every visit, such as the repository's bot rules. */
  notice?: ReactNode;
  onSent: () => void;
  /** The conversation changed: for the roster's last line. */
  onChange?: (entries: Entry[]) => void;
  /** Opens the bot's profile, where its rule is. */
  onEditRule?: () => void;
  /** The bot said something (an answer, or news of a task): a minimized bubble shows it. */
  onReply?: (text: string) => void;
  /** On screen: false while its bubble is minimized, the chat carrying on unseen. */
  shown?: boolean;
  /**
   * Where answers come from in place of the server: a sample bot's recorded ones
   * (`team-sample.ts`), given the question just asked.
   */
  answerWith?: (question: string) => AsyncIterable<BotChatEvent>;
  /** Kept on the account, shared across devices; false for a sample, kept in this browser only. */
  kept?: boolean;
  /** The line under the box, in place of the one about the model key and the keys. */
  hint?: ReactNode;
  /** What to ask first, under the greeting; a sample's are what it has answers to. */
  suggestions?: readonly string[];
}) {
  const repo = bot.repo;
  const [owner = "", name = ""] = repo.split("/");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  /** One of the person's messages being edited, to ask again from there. */
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  /** The answer as it is being written; null when none is. */
  const [live, setLive] = useState<string | null>(null);
  /** What the bot is looking up for this answer, as it goes ("Reading #12"). */
  const [looking, setLooking] = useState<string[]>([]);
  /** Stops the answer being written. */
  const stopper = useRef<AbortController | null>(null);
  /** The account's copy has been read (or could not be): only then does the bot report back. */
  const [synced, setSynced] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  /** What was typed before the microphone was pressed: what is said goes after it. */
  const typedBefore = useRef("");
  const voice = useVoice((spoken) => setDraft(joinDraft(typedBefore.current, spoken)));
  /** Pictures and text files for the next message (`attachments.ts`). */
  const att = useAttachments();
  /** The pictures each message of this visit was sent with, to show them in it. */
  const [sentPictures, setSentPictures] = useState<Record<string, AgentImage[]>>({});
  /** What the newest message was sent with: asking another model sends it again. */
  const lastAttached = useRef<Attached>(NOTHING_ATTACHED);
  const box = useRef<HTMLTextAreaElement>(null);
  /** The conversation as it is now, for code that runs after an await. */
  const latest = useRef<Entry[]>([]);
  const botId = bot.id;
  /** What this bot remembers: lines a reply offers wait here for a yes (`memory.ts`). */
  // A sample (kept nowhere) has no memory on the account to read.
  const memory = useMemory(bot.id, kept);
  /** Lines each reply offered to remember, by the reply's id: this visit only. */
  const [offers, setOffers] = useState<Record<string, string[]>>({});
  /** Another saved model for an answer that did not come, by that entry's id: this visit only. */
  const [others, setOthers] = useState<Record<string, ProviderId>>({});

  const show = (next: Entry[]) => {
    latest.current = next;
    setEntries(next);
  };

  useEffect(() => {
    let cancel = false;
    const key = chatKey({ id: botId });
    let local = loadChat(key);
    if (local.length === 0) {
      // A conversation kept per repository, before bots had names, carries over once, here.
      local = loadChat(repo);
      if (local.length > 0) {
        saveChat(key, local);
        clearSavedChat(repo);
      }
    }
    const opened = new Set(local.map((e) => e.id));
    show(local);
    if (!kept) {
      setSynced(true);
      return;
    }
    setSynced(false);
    // The account's copy is the one every device shares.
    void loadBotChat({ data: { id: botId } })
      .then((kept) => {
        if (cancel) return;
        setSynced(true);
        if (!kept.ok) return;
        if (kept.updatedAt === null) {
          // Never kept on the account: this browser's copy goes up.
          if (latest.current.length > 0)
            void saveBotChat({ data: { id: botId, entries: latest.current.slice(-KEEP) } }).catch(
              () => {},
            );
          return;
        }
        // The account's copy wins (even an empty, cleared one); what was just said is kept.
        const merged = mergeChats(kept.entries, latest.current, opened);
        show(merged);
        saveChat(key, merged);
        if (merged.length > kept.entries.length)
          void saveBotChat({ data: { id: botId, entries: merged } }).catch(() => {});
      })
      .catch(() => {
        // Offline or signed out: this browser's copy stands, and nothing goes up.
        if (!cancel) setSynced(true);
      });
    return () => {
      cancel = true;
    };
  }, [botId, repo, kept]);
  useEffect(() => {
    if (shown) followEnd(end.current, entries.length > 0 || busy);
  }, [entries.length, busy, shown, live, looking.length]);

  // Leaving (the bubble closed, another bot chosen): an answer still being written stops.
  useEffect(() => () => stopper.current?.abort(), []);

  // ⌘/Ctrl+L, or the + menu: the text selected in the thread, quoted in the box.
  const quoting = useQuote({ thread, box, draft, setDraft });
  /** What was selected as the + was pressed, for its menu. */
  const [quotable, setQuotable] = useState<string | null>(null);

  const update = (next: Entry[]) => {
    show(next);
    saveChat(chatKey(bot), next);
    if (kept)
      void saveBotChat({ data: { id: bot.id, entries: next.slice(-KEEP) } }).catch(() => {});
    onChange?.(next);
  };

  const reportRef = useLatest({ update, open: setup.open, onReply });
  // The bot comes back: a task sent from here that has settled gets a message, once.
  useEffect(() => {
    if (!synced) return;
    const due = reportsDue(latest.current, tasks);
    if (due.length === 0) return;
    const at = new Date().toISOString();
    const reports = due.map((task) => reportEntry(task, id(), at, reportRef.current.open));
    reportRef.current.update([...latest.current, ...reports]);
    const said = reports.at(-1)?.text;
    if (said) reportRef.current.onReply?.(said);
  }, [tasks, synced, reportRef]);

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
    await answer(asked, attached);
  }

  /** The question once more, this once to another saved model, because the person pressed for it. */
  async function askOther(provider: ProviderId) {
    const last = latest.current.at(-1);
    if (busy || last?.role !== "assistant" || !last.error) return;
    const rest = latest.current.slice(0, -1);
    update(rest);
    await answer(rest, lastAttached.current, { provider, failed: last });
  }

  /**
   * Back to one of the person's messages, said again as edited: what came after it is put aside as
   * an earlier version (`rewindTo`), here and on the account, and the bot answers afresh.
   */
  async function askAgainFrom(messageId: string, text: string) {
    if (busy) return;
    const next = rewindTo(latest.current, messageId, text, id());
    if (!next) return;
    setEditing(null);
    lastAttached.current = NOTHING_ATTACHED;
    update(next);
    await answer(next, NOTHING_ATTACHED);
  }

  /** Another version of what follows entry `at`: an earlier question and what followed it. */
  function showOther(at: number, index: number) {
    if (busy) return;
    setEditing(null);
    update(showVersion(latest.current, at, index));
  }

  /**
   * Asks the bot about the conversation as it stands, and shows the answer as it is written.
   * `other`: by another saved model, in place of the answer that failed.
   */
  async function answer(
    asked: Entry[],
    attached: Attached,
    other?: { provider: ProviderId; failed: Entry },
  ) {
    setBusy(true);
    // The server reads the newest turns, each clipped: send no more than it takes.
    const turns: ChatTurn[] = asked
      .filter((e) => !(e.role === "assistant" && e.error))
      .slice(-CHAT_LIMITS.turns)
      .map((e) => ({ role: e.role, text: turnText(e).slice(0, CHAT_LIMITS.turnChars) }));
    setLive("");
    setLooking([]);
    const control = new AbortController();
    stopper.current = control;
    let raw = "";
    let out: BotChatReply | null = null;
    let stopped = false;
    // Stop ends the read at once; letting go of the stream ends the request, and the model with it.
    const stoppedNow = new Promise<never>((_, reject) =>
      control.signal.addEventListener("abort", () => reject(new Error("Stopped.")), {
        once: true,
      }),
    );
    stoppedNow.catch(() => {});
    let iterator: AsyncIterator<BotChatEvent> | null = null;
    try {
      const question = asked.filter((e) => e.role === "user").at(-1)?.text ?? "";
      const events = await Promise.race([
        answerWith
          ? Promise.resolve(answerWith(question))
          : botChat({
              data: {
                owner,
                repo: name,
                botId: bot.id,
                turns,
                ...(attached.images.length > 0 ? { images: attached.images } : {}),
                ...(attached.files.length > 0 ? { files: attached.files } : {}),
                ...(other ? { provider: other.provider } : {}),
                ...PrivacyChoice.requestField(),
              },
            }),
        stoppedNow,
      ]);
      iterator = events[Symbol.asyncIterator]();
      while (true) {
        const next = await Promise.race([iterator.next(), stoppedNow]);
        if (next.done) break;
        const event = next.value;
        if (event.type === "text") {
          raw += event.text;
          setLive(liveText(raw));
        } else if (event.type === "look") {
          // Text before a lookup was the model thinking aloud, not its answer.
          raw = "";
          setLive("");
          setLooking((now) => [...now, event.line]);
        } else out = event.reply;
      }
    } catch (err) {
      if (control.signal.aborted) {
        stopped = true;
        void iterator?.return?.(undefined)?.catch(() => {});
      } else
        out = {
          ok: false,
          error: errorText(err, "The bot could not answer."),
        };
    }
    stopper.current = null;
    let reply: Entry | null;
    const at = new Date().toISOString();
    if (out?.ok) {
      reply = {
        id: id(),
        role: "assistant",
        text: out.reply,
        looked: out.looked,
        cards: out.proposals.map((p) => ({ ...p, at })),
        ...(out.aside ? { aside: out.aside } : {}),
      };
      if (out.memories.length > 0) {
        memory.add(out.memories);
        const replyId = reply.id;
        const offered = out.memories;
        setOffers((now) => ({ ...now, [replyId]: offered.map((m) => m.id) }));
      }
    } else if (out) {
      reply = { id: id(), role: "assistant", text: out.error, error: true };
      const failedId = reply.id;
      const next = out.other;
      if (next) setOthers((now) => ({ ...now, [failedId]: next }));
    } else if (stopped || control.signal.aborted) {
      // Stopped: what was written so far stays, as it was on screen.
      const sofar = liveText(raw);
      reply = sofar ? { id: id(), role: "assistant", text: sofar } : null;
    } else reply = { id: id(), role: "assistant", text: cutOffLine(), error: true };
    setLive(null);
    setLooking([]);
    setBusy(false);
    if (!reply) {
      // Stopped before another model wrote a word: the answer that failed is back, with its button.
      if (other) update([...latest.current, other.failed]);
      return;
    }
    // After the conversation as it is now: a card sent or dismissed meanwhile stays so.
    update([...latest.current, reply]);
    if (reply.role === "assistant" && !reply.error) onReply?.(reply.text);
    if (reply.role === "assistant") await sendByRule(reply.id, reply.cards ?? []);
  }

  /** The bot's rule at work: a check on a pull request sends itself, and says so. */
  async function sendByRule(entryId: string, cards: Card[]) {
    if (!setup.workflow) return;
    let sent = false;
    for (const [i, card] of cards.entries()) {
      const thread = setup.open.find((o) => o.number === card.number);
      if (!sendsItself(card, bot.allow, Boolean(thread?.isPull))) continue;
      try {
        const out = await askBot({
          data: { owner, repo: name, number: card.number, task: card.task },
        });
        if (!out.ok) continue;
        setCard(entryId, i, {
          sent: {
            number: out.number,
            url: out.url,
            at: new Date(Date.now() - 60_000).toISOString(),
          },
          auto: true,
        });
        sent = true;
      } catch {
        // Left for a click, as without the rule.
      }
    }
    if (sent) onSent();
  }

  const setCard = (entryId: string, index: number, patch: Partial<Card>) =>
    update(
      latest.current.map((e) =>
        e.id === entryId && e.role === "assistant"
          ? { ...e, cards: e.cards?.map((c, i) => (i === index ? { ...c, ...patch } : c)) }
          : e,
      ),
    );

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={`Chat with ${bot.name}`}>
      <div className="flex min-h-14 items-center justify-between gap-2 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">{lead}</div>
        <div className="flex shrink-0 items-center gap-1">
          {entries.length > 0 && (
            <ChatExportMenu title={`Chat with ${bot.name}`} botName={bot.name} entries={entries} />
          )}
          {entries.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => update([])}
              aria-label="Clear the chat"
              title="Clear the chat"
            >
              <Trash2 className="size-4" />
            </Button>
          )}
          {actions}
        </div>
      </div>
      {notice}

      <div data-chat-scroll className="relative min-h-0 flex-1 overflow-y-auto" aria-live="polite">
        <div ref={thread} className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 sm:px-6">
          <AddToChat thread={thread} onAdd={quoting.quote} />
          {entries.length === 0 && !busy && (
            <div className="flex flex-col items-center px-2 py-6 text-center">
              <MascotAvatar mascot={bot.mascot} mood={mood} size={72} />
              <p className="mt-4 text-lg font-medium text-balance">Hi, I&apos;m {bot.name}.</p>
              <p className="mt-1 max-w-md text-sm text-pretty text-muted">
                I look after <span className="font-mono text-xs">{repo}</span>: I read its issues,
                pull requests and CI, and suggest tasks. Nothing reaches GitHub until you send it.
              </p>
              {intro ?? (
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void send(s)}
                      className="h-9 rounded-full border border-border px-3.5 text-sm text-muted transition-colors hover:border-fg/30 hover:text-fg"
                    >
                      {s}
                    </button>
                  ))}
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
                      <Mentioned
                        text={entry.text}
                        paragraph
                        className="max-w-[min(32rem,85%)] rounded-2xl border border-border bg-surface px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap shadow-sm [overflow-wrap:anywhere]"
                        render={(part) => part}
                      />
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
              <div key={entry.id} className="min-w-0 space-y-3">
                {entry.error ? (
                  <ChatError
                    text={entry.text}
                    busy={busy}
                    other={
                      at === entries.length - 1 && others[entry.id]
                        ? {
                            id: others[entry.id]!,
                            sends: `this chat and what ${bot.name} looks up in ${repo}`,
                            onAsk: () => void askOther(others[entry.id]!),
                          }
                        : undefined
                    }
                    onRetry={
                      askedBefore(entries, at)
                        ? () => {
                            const again = askedBefore(entries, at);
                            if (again) void send(again);
                          }
                        : undefined
                    }
                  />
                ) : (
                  <>
                    <Reply
                      text={entry.text}
                      open={setup.open}
                      repo={repo}
                      branch={setup.defaultBranch}
                    />
                    {!busy && <SpeakButton text={entry.text} />}
                  </>
                )}
                {offers[entry.id]?.map((offerId) => (
                  <MemoryOffer key={offerId} id={offerId} store={memory} />
                ))}
                {entry.aside && <p className="text-xs text-pretty text-muted">{entry.aside}</p>}
                {entry.looked && entry.looked.length > 0 && (
                  <p className="flex flex-wrap items-center gap-1.5 text-xs text-subtle">
                    <Check className="size-3 shrink-0 text-ok" aria-hidden />
                    {[...new Set(entry.looked)].map((line) => (
                      <span
                        key={line}
                        className="rounded-full border border-border bg-elevated px-2 py-0.5 text-muted"
                      >
                        {line}
                      </span>
                    ))}
                  </p>
                )}
                {entry.cards?.map((card, i) =>
                  card.dismissed ? null : (
                    <ProposalCard
                      key={i}
                      card={card}
                      bot={bot.name}
                      allow={bot.allow}
                      asked={entry.report ? null : askedBefore(entries, at)}
                      onEditRule={onEditRule}
                      owner={owner}
                      name={name}
                      setup={setup}
                      task={taskFor(card, tasks)}
                      now={now}
                      onSent={(sent) => {
                        setCard(entry.id, i, { sent });
                        onSent();
                      }}
                      onDismiss={() => setCard(entry.id, i, { dismissed: true })}
                    />
                  ),
                )}
                {at === entries.length - 1 && !busy && !entry.error && (
                  <FollowUps
                    asks={replyFollowUps(entry.text).asks}
                    onAsk={(ask) => void send(ask)}
                  />
                )}
              </div>
            ),
          )}

          {busy &&
            (live ? (
              <div className="min-w-0 space-y-2">
                {looking.length > 0 && (
                  <p className="flex flex-wrap items-center gap-1.5">
                    {looking.map((line, index) => (
                      <span
                        key={`${line}-${index}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-xs text-fg"
                      >
                        <span
                          className="size-1.5 animate-pulse rounded-full bg-accent"
                          aria-hidden
                        />
                        {line}
                      </span>
                    ))}
                  </p>
                )}
                <Reply
                  text={live}
                  open={setup.open}
                  repo={repo}
                  branch={setup.defaultBranch}
                  writing
                />
              </div>
            ) : (
              <Thinking bot={bot} looking={looking.at(-1)} />
            ))}
          <div ref={end} />
        </div>
      </div>

      {/* The conversation fades under the box, as in your own bot's chat; no rule across the page. */}
      <form
        className="relative px-3 pt-1 pb-3 before:pointer-events-none before:absolute before:inset-x-0 before:-top-6 before:h-6 before:bg-linear-to-t before:from-bg before:to-transparent"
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
          <div className="rounded-3xl border border-border bg-surface shadow-sm focus-within:border-fg/25">
            <AttachTray att={att} />
            <div className="flex items-end gap-2 p-1.5">
              <ComposerMenu
                att={att}
                disabled={busy}
                onOpen={() => setQuotable(quoting.selected())}
                actions={
                  quotable
                    ? [
                        {
                          label: "Quote the selected text",
                          icon: TextQuote,
                          keys: "⌘/Ctrl+L",
                          onSelect: () => quoting.quote(quotable),
                        },
                      ]
                    : []
                }
              />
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
                maxLength={6000}
                placeholder={voice.listening ? "Listening…" : `Message ${bot.name}`}
                aria-label={`Message to ${bot.name}`}
                className="max-h-40 min-h-10 [field-sizing:content] border-0 bg-transparent focus-visible:ring-0"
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
                  onClick={() => stopper.current?.abort()}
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
          ) : (
            <p className="mt-2 px-1 text-xs text-subtle">
              {hint ?? (
                <>
                  Uses your model key from Settings. Enter sends, Shift+Enter adds a line. ⌘/Ctrl+L
                  quotes selected text.
                </>
              )}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}

/** Text, with the open threads and files it names as links. */
function Linked({
  text,
  open,
  repo,
  branch,
}: {
  text: string;
  open: Thread[];
  repo: string;
  branch: string;
}) {
  return (
    <>
      {withRefs(text, open).map((part, i) =>
        typeof part === "string" ? (
          <FileBits key={i} text={part} repo={repo} branch={branch} />
        ) : (
          <RefLink key={i} thread={part} repo={repo} />
        ),
      )}
    </>
  );
}

function FileBits({ text, repo, branch }: { text: string; repo: string; branch: string }) {
  return (
    <>
      {withFiles(text).map((part, i) =>
        typeof part === "string" ? (
          <Inline key={i} text={part} />
        ) : (
          <FileLink key={i} repo={repo} branch={branch} file={part} />
        ),
      )}
    </>
  );
}

function FileLink({ repo, branch, file }: { repo: string; branch: string; file: FileRef }) {
  const clean = file.path.replace(/^\.\//, "");
  const safeBranch = branch.split("/").map(encodeURIComponent).join("/");
  const path = clean
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  const href = `https://github.com/${repo}/blob/${safeBranch}/${path}${file.line ? `#L${file.line}` : ""}`;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="font-mono text-[0.92em] text-accent hover:underline"
    >
      {file.line ? `${file.path}:${file.line}` : file.path}
    </a>
  );
}

/** `#12`, as a link to GitHub, with a card on hover or focus: what it is, and its title. */
function RefLink({ thread, repo }: { thread: Thread; repo: string }) {
  return (
    <span className="group relative inline-block">
      <a
        href={`https://github.com/${repo}/${thread.isPull ? "pull" : "issues"}/${thread.number}`}
        target="_blank"
        rel="noreferrer"
        className="font-medium text-accent hover:underline"
        aria-label={`${thread.isPull ? "Pull request" : "Issue"} #${thread.number}: ${thread.title}`}
      >
        #{thread.number}
      </a>
      <span
        role="tooltip"
        className="pointer-events-none invisible absolute bottom-full left-0 z-20 mb-1.5 w-64 rounded-xl border border-border bg-surface p-3 text-left opacity-0 shadow-lg transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
      >
        <span className="flex items-center gap-1.5 text-xs text-ok">
          {thread.isPull ? (
            <GitPullRequest className="size-3.5" />
          ) : (
            <CircleDot className="size-3.5" />
          )}
          Open {thread.isPull ? "pull request" : "issue"} #{thread.number}
        </span>
        <span className="mt-1 block text-sm font-medium text-fg">{thread.title}</span>
        <span className="mt-0.5 block font-mono text-xs text-subtle">{repo}</span>
      </span>
    </span>
  );
}

function Reply({
  text,
  open,
  repo,
  branch,
  writing = false,
}: {
  text: string;
  open: Thread[];
  repo: string;
  branch: string;
  /** Still being written: a caret at its end. */
  writing?: boolean;
}) {
  return (
    <div
      className={cn(
        "space-y-2 text-sm leading-relaxed [overflow-wrap:anywhere]",
        writing && "reply-writing",
      )}
    >
      {parseMarkdown(replyFollowUps(text).text).map((block, i) =>
        block.type === "ul" ? (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {block.items.map((item, j) => (
              <li key={j}>
                <Mentioned
                  text={item}
                  render={(part) => <Linked text={part} open={open} repo={repo} branch={branch} />}
                />
              </li>
            ))}
          </ul>
        ) : block.type === "code" ? (
          <pre
            key={i}
            className="overflow-x-auto rounded-lg border border-border bg-elevated p-3 font-mono text-xs"
          >
            {block.text}
          </pre>
        ) : (
          <Mentioned
            key={i}
            text={block.text}
            paragraph
            className={block.type === "h" ? "font-medium" : undefined}
            render={(part) => <Linked text={part} open={open} repo={repo} branch={branch} />}
          />
        ),
      )}
    </div>
  );
}

function Thinking({ bot, looking }: { bot: BotProfile; looking?: string }) {
  return (
    <Typing
      name={bot.name}
      avatar={<MascotAvatar mascot={bot.mascot} mood="thinking" size={28} />}
      phrases={looking ? [`${looking}…`] : THINKING}
    />
  );
}

function ProposalCard({
  card,
  bot,
  allow,
  asked,
  onEditRule,
  owner,
  name,
  setup,
  task,
  now,
  onSent,
  onDismiss,
}: {
  card: Card;
  /** The bot's name, so the card says who wants to act. */
  bot: string;
  allow: BotProfile["allow"];
  /** What the person said that led to this suggestion, quoted on the card. */
  asked: string | null;
  onEditRule?: () => void;
  owner: string;
  name: string;
  setup: BotSetup;
  task: BotTask | null;
  now: number;
  onSent: (sent: Sent) => void;
  onDismiss: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const thread = card.number ? setup.open.find((o) => o.number === card.number) : null;
  const request = isCheckCard(card)
    ? "Run Aperture Agent Check on it and report. Nothing is changed."
    : card.task;
  const long = !isCheckCard(card) && (request.length > 220 || request.split("\n").length > 4);

  if (card.sent && task) return <TaskCard task={task} now={now} next={false} />;
  const stale = expired(card, now);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const out = await askBot({
        data: { owner, repo: name, number: card.number, title: card.title, task: card.task },
      });
      if (out.ok)
        onSent({
          number: out.number,
          url: out.url,
          at: new Date(Date.now() - 60_000).toISOString(),
        });
      else setError(out.error);
    } catch (err) {
      setError(errorText(err, "Could not send."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={cn(
        "rounded-xl border p-4",
        stale ? "border-border bg-elevated/40" : "border-border bg-elevated",
      )}
    >
      <p
        className={cn(
          "flex items-center gap-2 text-xs font-medium",
          stale ? "text-muted" : "text-accent",
        )}
      >
        {isCheckCard(card) ? (
          <ShieldCheck className="size-3.5 shrink-0" />
        ) : (
          <GitPullRequest className="size-3.5 shrink-0" />
        )}
        <span className="min-w-0 truncate">{cardAsk(card, bot, thread ?? null)}</span>
      </p>
      {asked && (
        <p className="mt-2 line-clamp-2 border-l-2 border-border pl-2.5 text-xs text-muted">
          You asked: {asked}
        </p>
      )}
      <p
        className={cn(
          "mt-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]",
          long && !full && "line-clamp-4",
        )}
      >
        {request}
      </p>
      {long && (
        <button
          type="button"
          onClick={() => setFull((open) => !open)}
          className="mt-1 text-xs font-medium text-accent hover:underline"
        >
          {full ? "Show less" : "View full request"}
        </button>
      )}
      {card.sent && card.auto && (
        <p className="mt-3 flex flex-wrap items-center gap-x-2 text-xs text-muted">
          <ShieldCheck className="size-3.5 text-ok" />
          Sent by {bot}&apos;s rule: always allow checks.
          {onEditRule && (
            <button type="button" onClick={onEditRule} className="text-accent hover:underline">
              Edit rule
            </button>
          )}
        </p>
      )}
      {card.sent ? (
        <p className="mt-3 text-sm text-muted">
          Sent.{" "}
          <a
            href={card.sent.url}
            target="_blank"
            rel="noreferrer"
            className="text-accent hover:underline"
          >
            See it on GitHub
          </a>
          . Waiting for the workflow to pick it up…
        </p>
      ) : stale ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p className="flex items-center gap-1.5 text-sm text-muted">
            <Clock className="size-3.5" />
            Expired unsent after a day. The repository may have moved on.
          </p>
          {isCheckCard(card) && allow !== "checks" && onEditRule && (
            <Button size="sm" variant="outline" onClick={onEditRule} className="rounded-full">
              Always allow checks
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onDismiss} aria-label="Dismiss this task">
            <X className="size-4" />
            Dismiss
          </Button>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void send()} disabled={busy || !setup.workflow}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
            Send the task
          </Button>
          <Button size="sm" variant="ghost" onClick={onDismiss} aria-label="Dismiss this task">
            <X className="size-4" />
            Dismiss
          </Button>
          {!setup.workflow && (
            <span className="text-xs text-warn">Set up the workflow on this repo first.</span>
          )}
        </div>
      )}
      {error && <p className={cn("mt-2 text-sm text-danger")}>{error}</p>}
    </div>
  );
}
