import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Camera, Check, FileText, Paperclip, Plus, X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgentImage } from "@/lib/agent/images";
import { ACCEPT } from "@/lib/bot/attachments";
import { ImageTray, MessageImages } from "@/components/ide/image-tray";
import type { Attachments } from "./use-attachments";

/** What waits to go with the next message, above its box: each with a way to take it off. */
export function AttachTray({ att }: { att: Attachments }) {
  return (
    <>
      <ImageTray images={att.images} busy={att.busy} onRemove={att.removeImage} />
      {att.files.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-2.5 pt-2" aria-label="Files to send">
          {att.files.map((file, i) => (
            <li
              key={`${file.name}-${i}`}
              className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-surface py-1 pr-1 pl-2 text-xs"
            >
              <FileText className="size-3.5 shrink-0 text-subtle" aria-hidden />
              <span className="truncate">{file.name}</span>
              <button
                type="button"
                onClick={() => att.removeFile(i)}
                aria-label={`Remove ${file.name}`}
                className="grid size-5 place-items-center rounded text-subtle hover:text-fg"
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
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

/**
 * The + beside a chat's box: adding pictures and files (and a photo on a phone), plus the chat's own
 * switches, behind one button so the box stays calm. Arrow keys move, Escape closes.
 */
export function ComposerMenu({
  att,
  disabled,
  toggles = [],
}: {
  att: Attachments;
  disabled?: boolean;
  toggles?: ComposerToggle[];
}) {
  const [open, setOpen] = useState(false);
  const [camera, setCamera] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const photo = useRef<HTMLInputElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    // A camera choice only where there is one to hand: touch screens.
    setCamera(window.matchMedia("(pointer: coarse)").matches);
    const first = root.current?.querySelector<HTMLElement>('[role^="menuitem"]');
    first?.focus();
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
    "flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm text-fg outline-none hover:bg-elevated focus-visible:bg-elevated";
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
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(event) => {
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
          "grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-elevated hover:text-fg disabled:opacity-40",
          open && "bg-elevated text-fg",
        )}
      >
        <Plus className={cn("size-4.5 transition-transform", open && "rotate-45")} />
      </button>
      {open && (
        <div
          id={menuId}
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
          className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 py-1 pr-1 pl-2 text-xs text-fg"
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
              <span className="truncate">{f}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
