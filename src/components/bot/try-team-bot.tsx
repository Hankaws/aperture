import { useState } from "react";
import { BotChat } from "./bot-chat";
import { MascotAvatar } from "./mascot";
import { RolePicker } from "./role-picker";
import { BOT_ROLES } from "@/lib/bot/roles";
import {
  SAMPLE_TEAM_BOT,
  SAMPLE_TEAM_SETUP,
  sampleBotAs,
  sampleSuggestions,
  sampleTeamStream,
} from "@/lib/bot/team-sample";

/**
 * A team bot to talk to before GitHub is connected: the real chat, with Iris answering the
 * suggestions from recorded answers on the editor demo's project. A role picked for her adds a
 * question she answers that role's way, and starts the chat afresh. Kept in this browser only.
 */
export function TryTeamBot({ heading = "h2" }: { heading?: "h2" | "h3" } = {}) {
  const Heading = heading;
  const [roleId, setRoleId] = useState<string | null>(null);
  const role = BOT_ROLES.find((r) => r.id === roleId) ?? null;
  const bot = sampleBotAs(role);
  return (
    <section
      aria-labelledby="try-team-bot"
      className="overflow-hidden rounded-2xl border border-border bg-surface"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-xs text-subtle">
        <span className="rounded-full border border-border px-2 py-0.5 font-medium">Example</span>
        <Heading id="try-team-bot" className="font-medium text-fg">
          Try a team bot
        </Heading>
        <span>Recorded answers on a sample project. Nothing reaches GitHub.</span>
      </div>
      <div className="border-b border-border px-4 pb-2">
        <RolePicker
          label={`Give ${SAMPLE_TEAM_BOT.name} a role`}
          current={role?.personality}
          closeOnPick
          after={`Each adds a question ${SAMPLE_TEAM_BOT.name} answers the way that role works.`}
          onPick={(picked) => setRoleId((now) => (now === picked.id ? null : picked.id))}
        />
        <p aria-live="polite" className="text-xs text-muted empty:hidden">
          {role && (
            <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>
                Working as <strong className="font-medium text-fg">{role.label}</strong>:{" "}
                {role.blurb}
              </span>
              <button
                type="button"
                onClick={() => setRoleId(null)}
                className="min-h-6 text-accent underline underline-offset-2"
              >
                No role
              </button>
            </span>
          )}
        </p>
      </div>
      <div key={role?.id ?? "none"} className="flex h-[34rem] max-h-[80dvh] flex-col">
        <BotChat
          bot={bot}
          setup={SAMPLE_TEAM_SETUP}
          tasks={[]}
          now={Date.parse("2026-12-13T09:00:00Z")}
          mood="idle"
          kept={false}
          hint="A sample: it answers the suggestions from recorded answers."
          suggestions={sampleSuggestions(role?.id)}
          answerWith={(question) => sampleTeamStream(question, undefined, role?.id)}
          onSent={() => {}}
          lead={
            <>
              <MascotAvatar mascot={bot.mascot} mood="idle" size={32} />
              <span className="text-sm font-medium">{bot.name}</span>
              {role && <span className="text-xs text-subtle">· {role.label}</span>}
            </>
          }
        />
      </div>
    </section>
  );
}
