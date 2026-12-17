import { useRef } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import type { EditorView } from "@codemirror/view";
import {
  CornerDownRight,
  FileSearch,
  ListTree,
  PencilLine,
  Search,
  Wand2,
  Wrench,
} from "lucide-react";
import { currentEditor, runCodeAction, type CodeAction } from "@/lib/editor/ts-intel";
import { useIdeUi } from "@/lib/ui-store";
import { cn } from "@/lib/utils";

/** What the file's own actions do: Find opens the editor's search, Go to file the command palette. */
type FileAction = "find" | "goto";
type Action = CodeAction | FileAction;

type Item<Id> = { id: Id; label: string; keys: string; icon: typeof Wand2 };

const FILE_ACTIONS: ReadonlyArray<Item<FileAction>> = [
  { id: "find", label: "Find in file", keys: "Ctrl/⌘+F", icon: Search },
  { id: "goto", label: "Go to file or symbol…", keys: "Ctrl/⌘+P", icon: FileSearch },
];

const CURSOR_ACTIONS: ReadonlyArray<Item<CodeAction>> = [
  { id: "rename", label: "Rename symbol", keys: "F2", icon: PencilLine },
  { id: "refactor", label: "Refactor…", keys: "Ctrl/⌘+Shift+R", icon: Wrench },
  { id: "definition", label: "Go to definition", keys: "F12", icon: CornerDownRight },
  { id: "references", label: "Find references", keys: "Shift+F12", icon: ListTree },
];

const itemClass =
  "flex min-h-11 cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 text-sm text-fg outline-none data-[highlighted]:bg-list-hover";
const labelClass = "px-2.5 pt-1.5 pb-1 text-xs text-subtle";

function run(action: Action, editor: EditorView | null) {
  if (action === "find") return useIdeUi.getState().requestFind();
  if (action === "goto") return useIdeUi.getState().setCommandOpen(true);
  if (editor) runCodeAction(editor, action);
}

/**
 * The editor's keyboard-only actions as a button, for a screen with no keyboard: a phone, or a
 * tablet. Find in file and the command palette (go to a file, a symbol or a command), and
 * TypeScript's rename, refactor, go to definition and find references, each at the cursor as its
 * key would: tap a name in the code first.
 */
export function CodeActions({
  view = currentEditor,
  className,
  chip = false,
}: {
  /** The editor to act in; the one open now when not given. */
  view?: () => EditorView | null;
  className?: string;
  /** A labelled chip, for the selection bar, in place of the round button in the corner. */
  chip?: boolean;
}) {
  // Picked: the menu closes first, then the action runs, so its own box can take the focus.
  const picked = useRef<Action | null>(null);

  const items = <Id extends Action>(list: ReadonlyArray<Item<Id>>) =>
    list.map(({ id, label, keys, icon: Icon }) => (
      <Menu.Item key={id} className={itemClass} onSelect={() => (picked.current = id)}>
        <Icon className="size-4 text-subtle" strokeWidth={1.6} aria-hidden />
        <span className="flex-1">{label}</span>
        <kbd className="font-mono text-xs text-subtle">{keys}</kbd>
      </Menu.Item>
    ));

  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        {chip ? (
          <button
            type="button"
            data-code-actions-chip
            // Keep the selection: a tap here must not move the editor's cursor first.
            onMouseDown={(event) => event.preventDefault()}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-sm text-fg shadow-[var(--shadow-float)] data-[state=open]:bg-elevated",
              className,
            )}
          >
            <Wand2 className="size-4 text-subtle" strokeWidth={1.6} aria-hidden />
            Code actions
          </button>
        ) : (
          <button
            type="button"
            data-code-actions
            aria-label="Code actions"
            title="Code actions: find, go to a file, rename, refactor"
            className={cn(
              "size-11 place-items-center rounded-full border border-border bg-surface text-muted shadow-[var(--shadow-float)] transition-colors hover:text-fg data-[state=open]:text-fg",
              className,
            )}
          >
            <Wand2 className="size-5" strokeWidth={1.6} aria-hidden />
          </button>
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align={chip ? "center" : "end"}
          side="top"
          sideOffset={8}
          collisionPadding={8}
          data-code-actions-menu
          className="aperture-scroll z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-border bg-elevated p-1 shadow-[var(--shadow-float)]"
          onCloseAutoFocus={(event) => {
            const action = picked.current;
            if (!action) return;
            picked.current = null;
            event.preventDefault();
            run(action, view());
          }}
        >
          <Menu.Label className={labelClass}>In this project</Menu.Label>
          {items(FILE_ACTIONS)}
          <Menu.Separator className="my-1 h-px bg-border" />
          <Menu.Label className={labelClass}>
            At the cursor: tap a name in the code first
          </Menu.Label>
          {items(CURSOR_ACTIONS)}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
