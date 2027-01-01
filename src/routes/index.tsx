import { createFileRoute } from "@tanstack/react-router";
import { Landing } from "@/components/site/landing";
import { readSalesOpen } from "@/lib/billing/sales-open.api";
import { canonicalLink } from "@/lib/seo";

/** The front page, for everyone, signed in or not: the app is a click away (Open, Chat, Bot). */
export const Route = createFileRoute("/")({
  head: () => ({ links: [canonicalLink("/")] }),
  loader: () => readSalesOpen(),
  staleTime: 0,
  preloadStaleTime: 0,
  component: Home,
});

function Home() {
  return <Landing checkoutOpen={Route.useLoaderData()} />;
}
