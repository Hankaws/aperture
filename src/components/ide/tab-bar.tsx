import { useMemo, useRef } from "react";
import { Eye, FileCode, FileJson, FileText, Pin, X } from "lucide-react";
import { basename, cn, extOf } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace/store";
import { pendingPathKey } from "@/lib/workspace/edits";
import { useIdeUi } from "@/lib/ui-store";

const UNSAVED_TIP =
  "Edited since you last saved (Ctrl/⌘+S runs its save hooks). Your work is kept in this browser either way.";

function tabIcon(path: string) {
  const ext = extOf(path);
  if (ext === "json") return FileJson;
  if (ext === "md") return FileText;
  return FileCode;
}

/** Phone title bar: Preview and, while it is open, Code (shown above the preview). */
export function PreviewToggle({ className }: { className?: string }) {
  const open = useIdeUi((s) => s.designOpen);
  const codePeek = useIdeUi((s) => s.codePeek);
  const setOpen = useIdeUi((s) => s.setDesignOpen);
  const setCodePeek = useIdeUi((s) => s.setCodePeek);

  return (
    <div className="flex items-center gap-1">
      {open && (
        <button
          type="button"
          onClick={() => setCodePeek(!codePeek)}
          aria-pressed={codePeek}
          aria-label={codePeek ? "Hide code" : "Show code above preview"}
          className={cn(
            "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium",
            codePeek ? "bg-elevated text-fg" : "text-muted hover:bg-list-hover hover:text-fg",
          )}
        >
          <FileCode className="size-3.5" strokeWidth={2} />
          Code
        </button>
      )}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-pressed={open}
        aria-label={open ? "Close preview" : "Open preview"}
        className={cn(
          "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium pointer-coarse:h-10 md:h-7 md:px-2.5 md:text-[12px]",
          open
            ? "bg-accent text-bg"
            : "border border-border bg-elevated text-fg hover:bg-list-hover",
          className,
        )}
      >
        <Eye className="size-3.5" strokeWidth={2} />
        Preview
      </button>
    </div>
  );
}

/** Editor action at the right end of the tab bar, where VS Code and Cursor put "Open Preview". */
function PreviewAction() {
  const open = useIdeUi((s) => s.designOpen);
  const setOpen = useIdeUi((s) => s.setDesignOpen);
  return (
    <div className="hidden shrink-0 items-center border-l border-border px-1.5 md:flex">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-pressed={open}
        aria-label={open ? "Close preview" : "Open preview"}
        title={open ? "Close preview" : "Open preview beside the code"}
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium transition-colors",
          open ? "bg-elevated text-fg" : "text-muted hover:bg-elevated hover:text-fg",
        )}
      >
        <Eye className="size-3.5" strokeWidth={2} />
        Preview
      </button>
    </div>
  );
}

export function TabBar() {
  const openTabs = useWorkspace((s) => s.openTabs);
  const activePath = useWorkspace((s) => s.activePath);
  const previewPath = useWorkspace((s) => s.previewPath);
  const pinned = useWorkspace((s) => s.pinned);
  const dirtyPaths = useWorkspace((s) => s.dirtyPaths);
  const setActive = useWorkspace((s) => s.setActive);
  const closeTab = useWorkspace((s) => s.closeTab);
  const pinTab = useWorkspace((s) => s.pinTab);
  const openFile = useWorkspace((s) => s.openFile);
  const pendingKey = useWorkspace((s) => pendingPathKey(s.messages, s.activeCopyId));
  const pending = useMemo(() => new Set(pendingKey.split("|").filter(Boolean)), [pendingKey]);
  const strip = useRef<HTMLDivElement>(null);

  /** Closed from the keyboard, a tab hands the focus to the one beside it, or it would be lost. */
  function closeWithKey(path: string) {
    const at = openTabs.indexOf(path);
    closeTab(path);
    requestAnimationFrame(() => {
      const tabs = strip.current?.querySelectorAll<HTMLElement>("[data-tab]");
      (tabs?.[at] ?? tabs?.[at - 1] ?? strip.current)?.focus();
    });
  }

  return (
    <div className="ide-chrome-row flex items-stretch bg-surface">
      <div
        ref={strip}
        role="group"
        aria-label="Open files"
        tabIndex={-1}
        className="tab-strip flex min-w-0 flex-1 items-stretch"
      >
        {openTabs.length === 0 ? (
          <span className="flex items-center px-3 text-xs text-subtle">
            Open a file from Workspace to start
          </span>
        ) : (
          openTabs.map((path) => {
            const active = path === activePath;
            const preview = path === previewPath;
            const isPinned = pinned.includes(path);
            const dirty = dirtyPaths.includes(path);
            const Icon = tabIcon(path);
            const staged = pending.has(path);
            return (
              <div
                key={path}
                className={cn(
                  "group relative flex min-w-0 shrink-0 items-center gap-1 px-2.5",
                  active
                    ? "bg-bg text-fg shadow-[inset_0_2px_0_0_var(--color-accent)]"
                    : "text-muted hover:bg-tab-hover hover:text-fg",
                )}
                onDoubleClick={() => openFile(path)}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    closeTab(path);
                  }
                }}
              >
                <button
                  type="button"
                  data-tab
                  // As in the file tree: one Tab stop, and Delete closes it. Close and Pin beside it show under the mouse.
                  aria-current={active ? "true" : undefined}
                  aria-keyshortcuts="Delete"
                  onKeyDown={(e) => {
                    if (e.key !== "Delete") return;
                    e.preventDefault();
                    closeWithKey(path);
                  }}
                  className="flex max-w-52 items-center gap-1.5 truncate py-1.5 text-[13px] pointer-coarse:py-3"
                  title={
                    preview
                      ? "Preview tab — double-click to keep"
                      : isPinned
                        ? "Pinned"
                        : basename(path)
                  }
                  onClick={() => setActive(path)}
                >
                  {isPinned && <Pin className="size-3.5 shrink-0 text-subtle" strokeWidth={1.8} />}
                  <Icon
                    className={cn("size-3.5 shrink-0", active ? "text-accent" : "text-subtle")}
                    strokeWidth={1.6}
                  />
                  <span
                    className={cn("truncate", active && "font-medium", preview && "tab-preview")}
                  >
                    {basename(path)}
                  </span>
                  {staged && (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-ok"
                      aria-label="Staged change"
                    />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={isPinned ? `Unpin ${basename(path)}` : `Pin ${basename(path)}`}
                  className="hidden size-6 items-center justify-center rounded-md text-subtle hover:bg-elevated hover:text-fg group-hover:flex"
                  onClick={(e) => {
                    e.stopPropagation();
                    pinTab(path);
                  }}
                >
                  <Pin className={cn("size-3", isPinned && "text-fg")} strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  aria-label={
                    dirty ? `Unsaved · Close ${basename(path)}` : `Close ${basename(path)}`
                  }
                  title={dirty ? `Close · ${UNSAVED_TIP}` : undefined}
                  className={cn(
                    "relative items-center justify-center rounded-md hover:bg-elevated",
                    active || dirty
                      ? "flex size-6 opacity-100 pointer-coarse:size-9"
                      : "hidden size-6 group-hover:flex",
                  )}
                  // A click without a mouse button is a key press.
                  onClick={(e) => (e.detail === 0 ? closeWithKey(path) : closeTab(path))}
                >
                  {dirty && (
                    <span className="size-1.5 rounded-full bg-tab-modified group-hover:opacity-0" />
                  )}
                  <X
                    className={cn("size-3", dirty && "absolute opacity-0 group-hover:opacity-100")}
                  />
                </button>
              </div>
            );
          })
        )}
      </div>
      <PreviewAction />
    </div>
  );
}
