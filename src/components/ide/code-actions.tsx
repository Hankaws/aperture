import { useRef } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import type { EditorView } from "@codemirror/view";
import { CornerDownRight, ListTree, PencilLine, Wand2, Wrench } from "lucide-react";
import { runCodeAction, type CodeAction } from "@/lib/editor/ts-intel";
import { cn } from "@/lib/utils";

const ACTIONS: ReadonlyArray<{ id: CodeAction; label: string; keys: string; icon: typeof Wand2 }> =
  [
    { id: "rename", label: "Rename symbol", keys: "F2", icon: PencilLine },
    { id: "refactor", label: "Refactor…", keys: "Ctrl/⌘+Shift+R", icon: Wrench },
    { id: "definition", label: "Go to definition", keys: "F12", icon: CornerDownRight },
    { id: "references", label: "Find references", keys: "Shift+F12", icon: ListTree },
  ];

const itemClass =
  "flex min-h-11 cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 text-sm text-fg outline-none data-[highlighted]:bg-list-hover";

/**
 * The editor's keyboard-only TypeScript actions (rename, refactor, go to definition, find
 * references) as a button, for a screen with no keyboard: a phone, or a tablet. Each runs at the
 * cursor, as its key would; tap a name in the code first.
 */
export function CodeActions({
  view,
  className,
}: {
  view: () => EditorView | null;
  className?: string;
}) {
  // Picked: the menu closes first, then the action runs, so its own box can take the focus.
  const picked = useRef<CodeAction | null>(null);

  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button
          type="button"
          data-code-actions
          aria-label="Code actions"
          title="Code actions: rename, refactor, go to definition"
          className={cn(
            "size-11 place-items-center rounded-full border border-border bg-surface text-muted shadow-[var(--shadow-float)] transition-colors hover:text-fg data-[state=open]:text-fg",
            className,
          )}
        >
          <Wand2 className="size-5" strokeWidth={1.6} aria-hidden />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          side="top"
          sideOffset={8}
          collisionPadding={8}
          data-code-actions-menu
          className="z-50 w-64 rounded-lg border border-border bg-elevated p-1 shadow-[var(--shadow-float)]"
          onCloseAutoFocus={(event) => {
            const action = picked.current;
            if (!action) return;
            picked.current = null;
            event.preventDefault();
            const editor = view();
            if (editor) runCodeAction(editor, action);
          }}
        >
          <Menu.Label className="px-2.5 pt-1.5 pb-1 text-xs text-subtle">
            At the cursor: tap a name in the code first
          </Menu.Label>
          {ACTIONS.map(({ id, label, keys, icon: Icon }) => (
            <Menu.Item key={id} className={itemClass} onSelect={() => (picked.current = id)}>
              <Icon className="size-4 text-subtle" strokeWidth={1.6} aria-hidden />
              <span className="flex-1">{label}</span>
              <kbd className="font-mono text-xs text-subtle">{keys}</kbd>
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
