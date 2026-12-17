import { ChevronDown } from "lucide-react";
import { BOT_ROLES, ROLES_SOURCE, type BotRole } from "@/lib/bot/roles";

/**
 * "Start from a role": ways of working a bot can take on, adapted from The Agency, each setting
 * its focus. Folded until opened, so the four plain focuses stay the first thing to see.
 */
export function RolePicker({
  onPick,
  disabled,
  current,
  label = "Start from a role",
  after = "Each sets how the bot works; change it as you like after.",
  closeOnPick = false,
}: {
  onPick: (role: BotRole) => void;
  disabled?: boolean;
  /** The focus as it is now: the role it came from is marked. */
  current?: string;
  /** What the folded line says. */
  label?: string;
  /** The sentence after the credit: what picking one does. */
  after?: string;
  /** Fold it again once a role is picked, so what the role changed is in view. */
  closeOnPick?: boolean;
}) {
  return (
    <details className="group mt-2 rounded-xl border border-border">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-3 text-sm text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
        <ChevronDown
          className="size-4 shrink-0 -rotate-90 transition-transform group-open:rotate-0"
          aria-hidden
        />
        {label}
        <span className="text-xs text-subtle">({BOT_ROLES.length})</span>
      </summary>
      <ul className="grid gap-1 border-t border-border p-1.5 sm:grid-cols-2">
        {BOT_ROLES.map((role) => {
          const on = current?.trim() === role.personality;
          return (
            <li key={role.id}>
              <button
                type="button"
                disabled={disabled}
                aria-pressed={on}
                onClick={(event) => {
                  onPick(role);
                  if (closeOnPick) event.currentTarget.closest("details")?.removeAttribute("open");
                }}
                title={role.personality}
                className="flex h-full w-full flex-col items-start rounded-lg px-2.5 py-2 text-left hover:bg-surface disabled:opacity-60 aria-pressed:bg-accent/10"
              >
                <span className="text-sm font-medium text-fg">{role.label}</span>
                <span className="text-xs text-muted">{role.blurb}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="border-t border-border px-3 py-2 text-xs text-subtle">
        Adapted from{" "}
        <a
          href={ROLES_SOURCE.url}
          target="_blank"
          rel="noreferrer"
          className="text-accent underline underline-offset-2"
        >
          {ROLES_SOURCE.name}
        </a>{" "}
        ({ROLES_SOURCE.license}). {after}
      </p>
    </details>
  );
}
