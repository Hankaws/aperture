import { createFileRoute } from "@tanstack/react-router";
import { ChatPage } from "@/components/bot/chat-page";
import { ChatPreview } from "@/components/bot/chat-preview";
import { SiteNav } from "@/components/site/site-nav";
import { PanelBoundary } from "@/components/ui/panel-boundary";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { CHAT_ID } from "@/lib/bot/my-bot";
import { pageHead } from "@/lib/page-head";
import { Skeleton } from "@/components/ui/skeleton";

export const Route = createFileRoute("/chat")({
  validateSearch: (s: Record<string, unknown>): { c?: string } =>
    typeof s.c === "string" && CHAT_ID.test(s.c) ? { c: s.c } : {},
  head: () => pageHead("chat"),
  component: Chat,
});

/** The person's own bot, as Grok is theirs: its chats, on a page of their own. */
function Chat() {
  const { c } = Route.useSearch();
  const { user, isPending } = useCurrentUserState();
  // Signed in, the chat is in the app's frame (`ChatPage`); signed out, on the site.
  if (user)
    return (
      <PanelBoundary name="The chat" className="flex h-dvh flex-col bg-bg">
        <ChatPage chat={c} />
      </PanelBoundary>
    );
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-fg">
      {!isPending && <SiteNav />}
      <main className="mx-auto flex w-full max-w-6xl min-h-0 flex-1 flex-col px-4 py-6 sm:px-5">
        {isPending ? (
          <Skeleton className="min-h-[28rem] flex-1 rounded-[28px]" aria-hidden />
        ) : (
          <ChatPreview />
        )}
      </main>
    </div>
  );
}
