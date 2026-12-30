import { BookOpen, Search, Sparkles, Wrench } from "lucide-react";
import { ComposerSuggestions } from "./composer-suggestions";
import { cn } from "@/lib/utils";
import type { SlashHit } from "@/lib/agent/slash";

function iconFor(item: SlashHit) {
  if (item.skill) return BookOpen;
  if (item.name === "fix") return Wrench;
  if (item.name === "explain") return Search;
  return Sparkles;
}

export function SlashPopover({
  items,
  active,
  onPick,
  onDismiss,
}: {
  items: SlashHit[];
  active: number;
  onDismiss: () => void;
  onPick: (item: SlashHit) => void;
}) {
  if (items.length === 0) return null;
  return (
    <ComposerSuggestions active={active} onDismiss={onDismiss} label="Command suggestions">
      {items.map((item, index) => {
        const Icon = iconFor(item);
        return (
          <li key={`${item.skill ? "skill" : "command"}:${item.name}`}>
            <button
              type="button"
              // Keep the caret in Composer on press. Commit only on activation.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(item)}
              className={cn(
                "flex w-full items-start gap-2 px-2.5 py-1.5 text-left",
                index === active
                  ? "bg-list-focus text-fg"
                  : "text-muted hover:bg-list-hover hover:text-fg",
              )}
            >
              <Icon className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.7} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-1.5">
                  <span className="font-mono text-[13px] text-fg">/{item.name}</span>
                  {item.skill && (
                    <span className="text-xs tracking-wide text-subtle uppercase">skill</span>
                  )}
                </span>
                <span className="block text-xs leading-snug text-subtle">{item.description}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ComposerSuggestions>
  );
}
