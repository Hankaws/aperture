import { createFileRoute, notFound } from "@tanstack/react-router";
import { BotChat } from "@/components/bot/bot-chat";
import { FocusCard } from "@/components/bot/bot-profile";
import { MascotAvatar } from "@/components/bot/mascot";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import type { BotProfile } from "@/lib/bot/team";
import { SAMPLE_TEAM_BOT, SAMPLE_TEAM_SETUP } from "@/lib/bot/team-sample";
import { isTestSite } from "@/lib/test-site.api";

/**
 * A team bot's chat with a made-up bot, for the accessibility audit and browser checks: a real
 * team bot needs GitHub, which a test site cannot reach. Served only on a test site
 * (`isTestSite`); everywhere else it is not found. Asking it something fails as a bot that is
 * not on the account does, which shows the chat's error notice.
 */
export const Route = createFileRoute("/test/team-chat")({
  loader: async () => {
    if (!(await isTestSite())) throw notFound();
    return null;
  },
  head: () => ({
    meta: [{ title: "Team bot chat (test)" }, { name: "robots", content: "noindex" }],
  }),
  component: TeamChatTest,
});

/** The sample bot under another id: this page shows the real chat's answers (and its errors). */
// No focus yet, as a new bot: its chat opens with the card that asks for one (roles included).
const SAMPLE_BOT: BotProfile = { ...SAMPLE_TEAM_BOT, id: "testiris00000001", personality: "" };
const SAMPLE_SETUP = SAMPLE_TEAM_SETUP;

function TeamChatTest() {
  const { user, isPending } = useCurrentUserState();
  if (isPending) return null;
  if (!user) return <p className="p-6 text-sm text-muted">Sign in to see this page.</p>;
  return (
    <main className="flex h-dvh flex-col bg-bg text-fg">
      <BotChat
        bot={SAMPLE_BOT}
        setup={SAMPLE_SETUP}
        tasks={[]}
        now={Date.parse("2026-12-13T09:00:00Z")}
        mood="idle"
        onSent={() => {}}
        intro={<FocusCard bot={SAMPLE_BOT} onSaved={() => {}} />}
        lead={
          <>
            <MascotAvatar mascot={SAMPLE_BOT.mascot} mood="idle" size={32} />
            <h1 className="text-sm font-medium">{SAMPLE_BOT.name}</h1>
          </>
        }
      />
    </main>
  );
}
