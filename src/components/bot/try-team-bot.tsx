import { BotChat } from "./bot-chat";
import { MascotAvatar } from "./mascot";
import { SAMPLE_TEAM_BOT, SAMPLE_TEAM_SETUP, sampleTeamStream } from "@/lib/bot/team-sample";

/**
 * A team bot to talk to before GitHub is connected: the real chat, with Iris answering the four
 * suggestions from recorded answers on the editor demo's project. Kept in this browser only.
 */
export function TryTeamBot({ heading = "h2" }: { heading?: "h2" | "h3" } = {}) {
  const Heading = heading;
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
      <div className="flex h-[34rem] max-h-[80dvh] flex-col">
        <BotChat
          bot={SAMPLE_TEAM_BOT}
          setup={SAMPLE_TEAM_SETUP}
          tasks={[]}
          now={Date.parse("2026-12-13T09:00:00Z")}
          mood="idle"
          kept={false}
          hint="A sample: it answers the four suggestions from recorded answers."
          answerWith={(question) => sampleTeamStream(question)}
          onSent={() => {}}
          lead={
            <>
              <MascotAvatar mascot={SAMPLE_TEAM_BOT.mascot} mood="idle" size={32} />
              <span className="text-sm font-medium">{SAMPLE_TEAM_BOT.name}</span>
            </>
          }
        />
      </div>
    </section>
  );
}
