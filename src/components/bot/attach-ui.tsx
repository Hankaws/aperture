import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import {
  Camera,
  Check,
  ClipboardPaste,
  FileText,
  Paperclip,
  Plus,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgentImage } from "@/lib/agent/images";
import { ACCEPT } from "@/lib/bot/attachments";
import { ImageTray, MessageImages } from "@/components/ide/image-tray";
import type { Attachments } from "./use-attachments";

/** What waits to go with the next message, above its box: each with a way to take it off. */
export function AttachTray({ att }: { att: Attachments }) {
  if (!att.any && !att.preparingImages) return null;
  return (
    <div
      role="group"
      aria-label="Pending attachments"
      className="max-h-[max(5rem,30dvh)] overflow-y-auto pb-1"
    >
      <ImageTray
        images={att.images}
        busy={att.preparingImages}
        onRemove={att.removeImage}
        onCancel={att.cancelImages}
      />
      {att.files.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-2.5 pt-2" aria-label="Files to send">
          {att.files.map((file, i) => (
            <li
              key={`${file.name}-${i}`}
              className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-surface py-1 pr-1 pl-2 text-xs"
            >
              <FileText className="size-3.5 shrink-0 text-subtle" aria-hidden />
              <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
                {file.name}
              </span>
              <button
                type="button"
                onClick={() => att.removeFile(i)}
                aria-label={`Remove ${file.name}`}
                className="grid size-5 shrink-0 place-items-center rounded text-subtle hover:text-fg pointer-coarse:size-11"
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Something the chat can send along with each message, switched from the + menu. */
export type ComposerToggle = {
  /** The menu's line, e.g. "Send the open file". */
  label: string;
  /** The chip shown in the box while it is on. */
  chip: string;
  /** What it does, for the chip's tooltip. */
  hint: string;
  icon: LucideIcon;
  on: boolean;
  onChange: (on: boolean) => void;
};

/** Something else the + menu does once: quote the selection, start a new chat. */
export type ComposerAction = {
  label: string;
  icon: LucideIcon;
  /** A shortcut that does the same, shown at the end of the line. */
  keys?: string;
  onSelect: () => void;
};

/** The pictures on the clipboard, as files to attach; why not, when there are none or it can't be read. */
async function clipboardPictures(): Promise<File[] | string> {
  try {
    const items = await navigator.clipboard.read();
    const files: File[] = [];
    for (const item of items) {
      const type = item.types.find((t) => t.startsWith("image/"));
      if (!type) continue;
      const blob = await item.getType(type);
      const ext = type.split("/")[1]?.replace("jpeg", "jpg") || "png";
      files.push(new File([blob], `screenshot-${files.length + 1}.${ext}`, { type }));
    }
    return files.length > 0
      ? files
      : "There is no picture on the clipboard. Copy a screenshot, then try again.";
  } catch {
    return "This browser would not read the clipboard. Paste into the box with ⌘/Ctrl+V instead.";
  }
}

/**
 * The + beside a chat's box: adding pictures and files (and a photo on a phone), plus the chat's own
 * switches, behind one button so the box stays calm. Arrow keys move, Escape closes.
 */
export function ComposerMenu({
  att,
  disabled,
  toggles = [],
  actions = [],
  onOpen,
}: {
  att: Attachments;
  disabled?: boolean;
  toggles?: ComposerToggle[];
  actions?: ComposerAction[];
  /** Called as the button is pressed, before the press moves focus or clears a selection. */
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [camera, setCamera] = useState(false);
  const [clipboard, setClipboard] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<CSSProperties>({});
  // Kept over the conversation, under the chat's header: above the button when it fits there, else
  // below it when there is more room below (the box in the middle of an empty chat), else as tall
  // as the room above allows, scrolling.
  useLayoutEffect(() => {
    const el = menu.current;
    const button = trigger.current;
    if (!open || !el || !button) return setFit({});
    const chat =
      root.current?.closest("[data-chat-scroll]") ??
      root.current?.closest("form")?.parentElement?.querySelector("[data-chat-scroll]");
    const viewport = window.visualViewport;
    const fitMenu = () => {
      const viewTop = viewport?.offsetTop ?? 0;
      const viewBottom = viewTop + (viewport?.height ?? window.innerHeight);
      const top = Math.max(chat?.getBoundingClientRect().top ?? 0, viewTop + 8);
      const at = button.getBoundingClientRect();
      const height = el.scrollHeight + el.offsetHeight - el.clientHeight;
      const lift = Math.max(0, at.top - viewBottom);
      const above = at.top - lift - 8 - top;
      const below = viewBottom - at.bottom - 16;
      if (height > above && below > above) {
        setFit({
          top: "100%",
          bottom: "auto",
          marginTop: 8,
          maxHeight: Math.max(0, below),
          overflowY: "auto",
        });
      } else {
        setFit({
          marginBottom: 8 + lift,
          maxHeight: Math.max(above, 0),
          overflowY: "auto",
        });
      }
    };
    fitMenu();
    const observer = new ResizeObserver(fitMenu);
    if (chat) observer.observe(chat);
    window.addEventListener("resize", fitMenu);
    viewport?.addEventListener("resize", fitMenu);
    viewport?.addEventListener("scroll", fitMenu);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fitMenu);
      viewport?.removeEventListener("resize", fitMenu);
      viewport?.removeEventListener("scroll", fitMenu);
    };
  }, [open, camera, clipboard]);
  const picker = useRef<HTMLInputElement>(null);
  const photo = useRef<HTMLInputElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    // A camera choice only where there is one to hand: touch screens.
    setCamera(window.matchMedia("(pointer: coarse)").matches);
    // Reading pictures off the clipboard needs the async Clipboard API.
    setClipboard(typeof navigator.clipboard?.read === "function");
    const first = root.current?.querySelector<HTMLElement>('[role^="menuitem"]');
    first?.focus({ preventScroll: true });
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    return () => window.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };

  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(root.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => items[(i + items.length) % items.length]?.focus();
    if (event.key === "ArrowDown") go(at + 1);
    else if (event.key === "ArrowUp") go(at - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(items.length - 1);
    else if (event.key === "Escape") close();
    else if (event.key === "Tab") return setOpen(false);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const pick = (list: FileList | null, input: HTMLInputElement) => {
    const files = [...(list ?? [])];
    input.value = "";
    void att.attach(files);
  };

  const item =
    "flex min-h-10 w-full pointer-coarse:min-h-11 items-center gap-2.5 rounded-lg px-2.5 text-left text-sm text-fg outline-none hover:bg-elevated focus-visible:bg-elevated";
  return (
    <div ref={root} className="relative shrink-0">
      <input
        ref={picker}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={(event) => pick(event.target.files, event.target)}
      />
      <input
        ref={photo}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(event) => pick(event.target.files, event.target)}
      />
      <button
        ref={trigger}
        type="button"
        onPointerDown={() => {
          if (!open) onOpen?.();
        }}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(event) => {
          if (open) return;
          if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) onOpen?.();
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label="Add files and more"
        title="Add a picture or a file, and more. You can also paste or drop one here."
        className={cn(
          "grid size-9 pointer-coarse:size-11 place-items-center rounded-full text-muted transition-colors hover:bg-elevated hover:text-fg disabled:opacity-40",
          open && "bg-elevated text-fg",
        )}
      >
        <Plus className={cn("size-4.5 transition-transform", open && "rotate-45")} />
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          style={fit}
          role="menu"
          aria-label="Add files and more"
          onKeyDown={onMenuKey}
          className="absolute bottom-full left-0 z-40 mb-2 w-64 rounded-xl border border-border bg-bg p-1 shadow-[var(--shadow-float)]"
        >
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              close(false);
              picker.current?.click();
            }}
          >
            <Paperclip className="size-4 shrink-0 text-subtle" aria-hidden />
            Add pictures or files
          </button>
          {camera && (
            <button
              type="button"
              role="menuitem"
              className={item}
              onClick={() => {
                close(false);
                photo.current?.click();
              }}
            >
              <Camera className="size-4 shrink-0 text-subtle" aria-hidden />
              Take a photo
            </button>
          )}
          {clipboard && (
            <button
              type="button"
              role="menuitem"
              className={item}
              onClick={() => {
                close();
                void clipboardPictures().then((got) =>
                  typeof got === "string" ? att.fail(got) : att.attach(got),
                );
              }}
            >
              <ClipboardPaste className="size-4 shrink-0 text-subtle" aria-hidden />
              Paste a screenshot
            </button>
          )}
          {actions.length > 0 && <div className="my-1 h-px bg-border" role="separator" />}
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              role="menuitem"
              className={item}
              onClick={() => {
                close();
                a.onSelect();
              }}
            >
              <a.icon className="size-4 shrink-0 text-subtle" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{a.label}</span>
              {a.keys && <kbd className="shrink-0 text-xs text-subtle">{a.keys}</kbd>}
            </button>
          ))}
          {toggles.length > 0 && <div className="my-1 h-px bg-border" role="separator" />}
          {toggles.map((t) => (
            <button
              key={t.label}
              type="button"
              role="menuitemcheckbox"
              aria-checked={t.on}
              title={t.hint}
              className={item}
              onClick={() => {
                t.onChange(!t.on);
                close();
              }}
            >
              <t.icon className="size-4 shrink-0 text-subtle" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{t.label}</span>
              {t.on && <Check className="size-4 shrink-0 text-accent" aria-hidden />}
            </button>
          ))}
          <p className="px-2.5 pt-1.5 pb-1 text-xs text-subtle">
            You can also paste or drop files into the box.
          </p>
        </div>
      )}
    </div>
  );
}

/** The switches that are on, as chips in the box: each says what goes along and can be taken off. */
export function ToggleChips({ toggles }: { toggles: ComposerToggle[] }) {
  const on = toggles.filter((t) => t.on);
  if (on.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2 px-2.5 pt-2" aria-label="Sent with each message">
      {on.map((t) => (
        <li
          key={t.label}
          title={t.hint}
          className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-elevated py-1 pr-1 pl-2 text-xs text-fg"
        >
          <t.icon className="size-3.5 shrink-0 text-accent" aria-hidden />
          <span className="truncate">{t.chip}</span>
          <button
            type="button"
            onClick={() => t.onChange(false)}
            aria-label={`Turn off: ${t.label}`}
            className="grid size-5 place-items-center rounded text-subtle hover:text-fg"
          >
            <X className="size-3" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** What a message came with, in the thread: its pictures this visit, and the names of the rest. */
export function SentAttachments({
  pictures,
  names,
}: {
  pictures: AgentImage[] | undefined;
  names: string[] | undefined;
}) {
  const rest = (names ?? []).filter((n) => !pictures?.some((p) => p.name === n));
  return (
    <>
      {pictures && pictures.length > 0 && (
        <div className="max-w-[85%]">
          <MessageImages images={pictures} />
        </div>
      )}
      {rest.length > 0 && (
        <ul className="flex max-w-[85%] flex-wrap justify-end gap-1.5" aria-label="Attached">
          {rest.map((f, i) => (
            <li
              key={`${f}-${i}`}
              className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border px-2 py-1 text-xs text-muted"
            >
              <Paperclip className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{f}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
