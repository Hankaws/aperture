import { createFileRoute, notFound } from "@tanstack/react-router";
import { BotChat } from "@/components/bot/bot-chat";
import { MascotAvatar } from "@/components/bot/mascot";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import type { BotProfile } from "@/lib/bot/team";
import type { BotSetup } from "@/lib/github/bot";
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

const SAMPLE_BOT: BotProfile = {
  id: "testiris00000001",
  name: "Iris",
  repo: "example/harbor-api",
  mascot: { color: "teal", body: "lens", face: "happy" },
  personality: "Reviews pull requests and keeps main green.",
  model: "",
  allow: "ask",
  lastLine: "",
  main: true,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const SAMPLE_SETUP: BotSetup = {
  fullName: "example/harbor-api",
  defaultBranch: "main",
  canWrite: true,
  isAdmin: false,
  workflow: null,
  ownerType: "User",
  appVariable: null,
  appSecret: null,
  secret: null,
  pullsAllowed: null,
  open: [],
};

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
