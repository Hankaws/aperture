import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { SitePage } from "@/components/site/site-page";
import { PageFrame } from "@/components/app/page-frame";
import { AgentScoreboardPage } from "@/components/site/agent-scoreboard-page";

/** How agents' pull requests held up across well-known open-source projects: a dated snapshot (`npm run scoreboard`). */
export const Route = createFileRoute("/scoreboard")({
  head: () => pageHead("scoreboard"),
  component: ScoreboardPage,
});

function ScoreboardPage() {
  return (
    <PageFrame>
      <main className={SitePage.main}>
        <AgentScoreboardPage />
      </main>
    </PageFrame>
  );
}
