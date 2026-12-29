import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  AtSign,
  Check,
  ChevronDown,
  Clock,
  ListTodo,
  MessageSquare,
  Paperclip,
  Plus,
  Bug,
  Sparkles,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import { useCloseOnLeave } from "@/lib/ui/use-close-on-leave";
import { cn } from "@/lib/utils";

/** How Composer takes the next message: a question, a plan, an edit, or a bug to find. */
export type ComposerMode = "ask" | "plan" | "edit" | "debug";

const MODES: Array<{ id: ComposerMode; label: string; hint: string; icon: LucideIcon }> = [
  {
    id: "ask",
    label: "Ask",
    hint: "Questions about the code. Nothing is edited.",
    icon: MessageSquare,
  },
  {
    id: "plan",
    label: "Plan",
    hint: "Composer posts a plan and waits for Build it.",
    icon: ListTodo,
  },
  {
    id: "edit",
    label: "Edit",
    hint: "Composer edits straight away. Nothing lands before Apply.",
    icon: Sparkles,
  },
  {
    id: "debug",
    label: "Debug",
    hint: "Names the cause as path:line, then the smallest fix. Nothing lands before Apply.",
    icon: Bug,
  },
];

/**
 * A small menu that opens above its button, inside the box, and closes on a click away, on Escape and
 * when Tab goes on.
 * It is kept inside Composer's panel: moved left when the panel is narrow, and no taller than the
 * room between the button and the panel's header, scrolling past that.
 */
function useMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const el = menu.current;
    const stack = box.current?.closest(".ide-stack");
    if (!open || !el || !stack) return;
    const fit = () => {
      const panel = stack.getBoundingClientRect();
      const below =
        stack.querySelector(".aperture-scroll")?.getBoundingClientRect().top ?? panel.top;
      // Measure from the trigger each time so a previous shift cannot accumulate.
      el.style.transform = "";
      el.style.maxWidth = `${Math.max(0, panel.width - 16)}px`;
      const at = el.getBoundingClientRect();
      const right = Math.min(panel.right, window.innerWidth) - 8;
      el.style.maxHeight = `${Math.max(120, at.bottom - Math.max(below, 0) - 4)}px`;
      if (at.right > right) el.style.transform = `translateX(${right - at.right}px)`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(stack);
    window.addEventListener("resize", fit);
    el.querySelector<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')?.focus({
      preventScroll: true,
    });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [open]);
  useEffect(() => {
    const stack = box.current?.closest(".ide-stack");
    if (!stack || !open) return;
    const button = trigger.current;
    const count = Number(stack.getAttribute("data-menu-open") || "0") + 1;
    stack.setAttribute("data-menu-open", String(count));
    return () => {
      const left = Number(stack.getAttribute("data-menu-open") || "1") - 1;
      if (left <= 0) stack.removeAttribute("data-menu-open");
      else stack.setAttribute("data-menu-open", String(left));
      // Back on its button, unless the focus is on something else already: Tab went on, or the item opened a box.
      const now = document.activeElement;
      if (!now || now === document.body) button?.focus({ preventScroll: true });
    };
  }, [open]);
  useCloseOnLeave(box, open, () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (!box.current?.contains(event.target as Node) && event.key !== "Escape") return;
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        return;
      }
      if (
        event.key !== "ArrowDown" &&
        event.key !== "ArrowUp" &&
        event.key !== "Home" &&
        event.key !== "End"
      )
        return;
      const items = [
        ...(menu.current?.querySelectorAll<HTMLElement>(
          '[role="menuitem"], [role="menuitemradio"]',
        ) ?? []),
      ];
      if (items.length === 0) return;
      event.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : event.key === "ArrowDown"
              ? (at + 1) % items.length
              : at <= 0
                ? items.length - 1
                : at - 1;
      items[next]?.focus();
    };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);
  return { open, setOpen, box, menu, trigger };
}

const PANEL =
  "absolute bottom-full z-30 mb-1.5 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-[var(--shadow-float)]";
const ROW =
  "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-elevated disabled:cursor-not-allowed disabled:opacity-50";

/**
 * The mode, inside the box: Ask, Plan, Edit, or Debug.
 */
export function ModeMenu({
  mode,
  onPick,
  disabled,
}: {
  mode: ComposerMode;
  onPick: (mode: ComposerMode) => void;
  disabled?: boolean;
}) {
  const { open, setOpen, box, menu, trigger } = useMenu();
  const current = MODES.find((m) => m.id === mode)!;
  return (
    <div ref={box} className="relative">
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Mode: ${current.label}`}
        title={current.hint}
        className="inline-flex h-7 pointer-coarse:h-11 items-center gap-1 rounded-full border border-border px-2.5 text-xs font-medium text-muted hover:text-fg disabled:opacity-50"
      >
        <current.icon className="size-3" aria-hidden />
        {current.label}
        <ChevronDown className="size-3 text-subtle" aria-hidden />
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label="Mode"
          data-menu="mode"
          className={cn(PANEL, "left-0 w-64")}
        >
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="menuitemradio"
              aria-checked={m.id === mode}
              onClick={() => {
                onPick(m.id);
                setOpen(false);
              }}
              className={ROW}
            >
              <m.icon className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-fg">{m.label}</span>
                <span className="block text-subtle">{m.hint}</span>
              </span>
              {m.id === mode && (
                <Check className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Everything else the box can take, behind one "+" as Grok's: context with @,
 * files and screenshots, a background run, and below, the crew and the quick
 * actions on the selection.
 */
export function PlusMenu({
  onContext,
  onAttach,
  onBackground,
  backgroundTitle,
  onBestOf,
  asked,
  children,
}: {
  onContext: () => void;
  onAttach: () => void;
  /** Runs the message in the background; left out when it cannot. */
  onBackground?: () => void;
  backgroundTitle?: string;
  /** Runs the message three times in the background and lets the checks pick; left out when it cannot. */
  onBestOf?: () => void;
  /** Goes up each time something outside asks for this menu, such as Show crew. */
  asked?: number;
  /** More, under the actions: the crew, the quick actions. */
  children?: ReactNode;
}) {
  const { open, setOpen, box, menu, trigger } = useMenu();
  useEffect(() => {
    if (asked) setOpen(true);
  }, [asked, setOpen]);
  const act = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  return (
    <div ref={box} className="relative">
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Add context, files and more"
        title="Add context, files and more"
        className="grid size-7 pointer-coarse:size-11 place-items-center rounded-full text-subtle hover:bg-elevated hover:text-fg"
      >
        <Plus className="size-4" />
      </button>
      {open && (
        <div
          ref={menu}
          data-menu="add"
          className={cn(PANEL, "left-0 w-[min(20rem,calc(100vw-2rem))]")}
        >
          {/* The menu proper; the crew and quick actions under it are buttons of their own. */}
          <div role="menu" aria-label="Add">
            <button type="button" role="menuitem" onClick={act(onContext)} className={ROW}>
              <AtSign className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden />
              <span>
                <span className="block font-medium text-fg">Add context</span>
                <span className="block text-subtle">A file or symbol, as typing @ does</span>
              </span>
            </button>
            <button type="button" role="menuitem" onClick={act(onAttach)} className={ROW}>
              <Paperclip className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden />
              <span>
                <span className="block font-medium text-fg">Add files or screenshots</span>
                <span className="block text-subtle">Or paste or drop them in the box</span>
              </span>
            </button>
            {onBackground && (
              <button type="button" role="menuitem" onClick={act(onBackground)} className={ROW}>
                <Clock className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden />
                <span>
                  <span className="block font-medium text-fg">Run in the background</span>
                  <span className="block text-subtle">{backgroundTitle}</span>
                </span>
              </button>
            )}
            {onBestOf && (
              <button type="button" role="menuitem" onClick={act(onBestOf)} className={ROW}>
                <Trophy className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden />
                <span>
                  <span className="block font-medium text-fg">Best of 3</span>
                  <span className="block text-subtle">
                    Three attempts in the background; the checks pick the best
                  </span>
                </span>
              </button>
            )}
          </div>
          {children && <div className="mt-1 space-y-2 border-t border-border p-2">{children}</div>}
        </div>
      )}
    </div>
  );
}
