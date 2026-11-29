import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { SiteNav } from "@/components/site/site-nav";
import { SiteFooter } from "@/components/site/site-footer";
import { PricingTable } from "@/components/site/pricing-table";
import { useAccount } from "@/lib/billing/use-account";
import { showPricing } from "@/lib/billing/pricing-visible";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/pricing")({ head: () => pageHead("pricing"), component: PricingPage });

function PricingPage() {
  const { account } = useAccount();

  if (!showPricing) return <Navigate to="/" />;

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <SiteNav />
      <main className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <p className="text-center text-xs font-medium tracking-[0.16em] text-subtle uppercase">Plans</p>
        <h1 className="mt-4 text-center text-4xl font-medium tracking-tight sm:text-5xl">Plans</h1>
        <p className="mx-auto mt-3 max-w-2xl text-center text-muted">
          Hobby is free and open source. You bring your own model key. Pro and Team add hosted Agent Check / Aperture
          Bot, and a server sandbox for tests that need real Node.
        </p>
        <div className="mt-10">
          <PricingTable currentPlan={account?.plan} checkoutOpen={account?.checkoutOpen} billing={account?.billing} />
        </div>
        <div className="mx-auto mt-14 max-w-2xl rounded-2xl border border-border bg-surface p-5">
          <h2 className="text-lg font-medium tracking-tight">What the plan actually limits</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
            <li>Composer, Chat, and Inline on Hobby, Pro, and Team.</li>
            <li>One send is one call on the key you attached.</li>
            <li>You pick your Grok, GPT, Claude, Gemini, or DeepSeek key. No silent Auto.</li>
            <li>Or a custom OpenAI-compatible endpoint, such as Ollama, LM Studio, or OpenRouter.</li>
            <li>Session cap on by default: about $1 on your keys per 24 hours. Raise it in Settings.</li>
            <li>Tab ghost-text uses a fast model on your key, not grok-4.5 per keystroke.</li>
            <li>
              Tests run free in your browser on every plan: <code className="font-mono text-xs whitespace-nowrap">node --test</code>,
              Vitest, or Jest, for projects without a build step or a DOM.
            </li>
            <li>
              Tests that need real Node run in your own CI: Agent Check runs them on your GitHub Actions runner.
              Pro adds a server sandbox for them (70 a month). Team shares 200 runs per seat a month across the org.
            </li>
            <li>The public demo plays recorded runs. It calls no model and uses no key.</li>
            <li>Your provider bill is theirs. We do not markup tokens on a key you attached.</li>
          </ul>
          <Link
            to="/settings"
            search={{ tab: "models" }}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-4")}
          >
            Go to model settings
          </Link>
          <Link to="/bot" search={{ tab: "check" }} className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "mt-4 ml-2")}>
            Set up Agent Check
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
