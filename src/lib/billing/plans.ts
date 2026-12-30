export type PlanId = "hobby" | "pro" | "team";
export type ProviderId = "grok" | "openai" | "anthropic" | "gemini" | "deepseek";
/** `local`: a model on the person's own machine, called from their browser (see agent/local-model.ts). */
export type ModelSource = "hosted" | "custom" | "local" | ProviderId;

export type Plan = {
  id: PlanId;
  name: string;
  blurb: string;
  monthly: number;
  yearlyMonthly: number;
  hostedTurns: number;
  byokSlots: number;
  tab: boolean;
  tabDaily: number;
  backgroundJobs: number;
  /** Sandbox verification runs per UTC month; 0 means the feature is off for this plan. */
  sandboxRuns: number;
  acp: boolean;
  featured?: boolean;
  cta: string;
  features: string[];
  /** Some of what the plan before it already holds, in that plan's own words, for the pricing card. */
  alsoIncluded?: { from: string; features: string[] };
  /** When true, the list price is per seat. */
  perSeat?: boolean;
  /**
   * Founding price for the first `foundingLimit` customers, locked for
   * `foundingLockMonths`. The list price remains `monthly`.
   */
  foundingMonthly?: number;
  foundingLimit?: number;
  foundingLockMonths?: number;
};

export const PLANS: Plan[] = [
  {
    id: "hobby",
    name: "Hobby",
    blurb: "You bring your own model key.",
    monthly: 0,
    yearlyMonthly: 0,
    hostedTurns: 50,
    // Keys and Tab are the person's own: more of either costs the deployment nothing.
    byokSlots: 5,
    tab: true,
    tabDaily: 0,
    // A job is one Composer turn run in the background, and an ACP agent a Composer flavour
    // or the person's own endpoint: both on their key, at no cost a panel turn does not have.
    backgroundJobs: 1,
    sandboxRuns: 0,
    acp: true,
    cta: "Start free",
    features: [
      "Composer, Chat, and Inline, not gated",
      "Plan before the first diff",
      "One send = one call on your key",
      "Up to five bring-your-own keys",
      "Tests run free in your browser",
      "Agent Check in your own GitHub Actions",
      "MCP check_change for your own agent",
      "One background job",
      "Download a zip of the project",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    blurb: "Everything in Hobby, and:",
    monthly: 12,
    // No yearly price is published yet; keep the field for existing billing code.
    yearlyMonthly: 12,
    hostedTurns: 500,
    byokSlots: 5,
    tab: true,
    tabDaily: 250,
    backgroundJobs: 1,
    sandboxRuns: 70,
    acp: true,
    featured: true,
    cta: "Get Pro",
    foundingMonthly: 9,
    foundingLimit: 50,
    foundingLockMonths: 12,
    features: [
      "Hosted Agent Check / Aperture Bot on your pull requests",
      "A red check blocks the merge; a skipped check never shows as a pass",
      "Tests that need real Node run in a sandbox (70 a month)",
    ],
    alsoIncluded: {
      from: "Hobby",
      features: [
        "Composer, Chat, and Inline, not gated",
        "Plan before the first diff",
        "One send = one call on your key",
        "Up to five bring-your-own keys",
        "Tests run free in your browser",
        "Agent Check in your own GitHub Actions",
        "MCP check_change for your own agent",
      ],
    },
  },
  {
    id: "team",
    name: "Team",
    blurb: "Everything in Pro, and:",
    monthly: 29,
    yearlyMonthly: 29,
    hostedTurns: 2000,
    byokSlots: 5,
    tab: true,
    tabDaily: 600,
    backgroundJobs: 3,
    sandboxRuns: 200,
    acp: true,
    perSeat: true,
    cta: "Get Team",
    foundingMonthly: 19,
    foundingLimit: 50,
    foundingLockMonths: 12,
    features: [
      "Sandbox tests (200 per seat a month, shared across your team)",
      "Three concurrent background jobs",
      "Starts at 2 seats, one bill for the org",
    ],
    alsoIncluded: {
      from: "Pro",
      features: [
        "Hosted Agent Check / Aperture Bot on your pull requests",
        "A red check blocks the merge; a skipped check never shows as a pass",
        "Composer, Chat, and Inline, not gated",
        "Up to five bring-your-own keys",
        "Tests run free in your browser",
      ],
    },
  },
];

export const PROVIDERS: Array<{
  id: ProviderId;
  label: string;
  short: string;
  hint: string;
  placeholder: string;
  /** Where its own account makes a key: the page its documentation sends you to (25 December 2026). */
  keysPage: string;
}> = [
  {
    id: "grok",
    label: "xAI Grok",
    short: "Grok",
    hint: "api.x.ai",
    placeholder: "xai-…",
    keysPage: "https://console.x.ai/team/default/api-keys",
  },
  {
    id: "openai",
    label: "OpenAI GPT",
    short: "GPT",
    hint: "api.openai.com",
    placeholder: "sk-…",
    keysPage: "https://platform.openai.com/api-keys",
  },
  {
    id: "anthropic",
    label: "Anthropic Claude",
    short: "Claude",
    hint: "api.anthropic.com",
    placeholder: "sk-ant-…",
    keysPage: "https://platform.claude.com/keys/api-keys",
  },
  {
    id: "gemini",
    label: "Google Gemini",
    short: "Gemini",
    hint: "aistudio.google.com",
    placeholder: "AQ.…",
    keysPage: "https://aistudio.google.com/apikey",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    short: "DeepSeek",
    hint: "api.deepseek.com",
    placeholder: "sk-…",
    keysPage: "https://platform.deepseek.com/api_keys",
  },
];

export function planById(id: string): Plan {
  return PLANS.find((p) => p.id === id) ?? PLANS[0]!;
}

/** A plan in one line, where no list follows: the pricing card's words lead into one. */
export function planLine(plan: Plan): string {
  return plan.blurb.replace(/, and:$/, ", and more.");
}

/**
 * Monthly sandbox cap for a plan. Pro is a flat 70. Team is 200 per seat,
 * pooled: an org of N seats shares 200 × N runs, not 200 each.
 */
export function sandboxAllowance(plan: Pick<Plan, "sandboxRuns" | "perSeat">, seats = 1): number {
  if (plan.sandboxRuns <= 0) return 0;
  const n = Number.isFinite(seats) ? Math.max(1, Math.floor(seats)) : 1;
  return plan.perSeat ? plan.sandboxRuns * n : plan.sandboxRuns;
}

/** The unit shown after the dollar amount, e.g. " / mo" or " / seat / mo". */
export function planPriceUnit(plan: Pick<Plan, "perSeat">): string {
  return plan.perSeat ? " / seat / mo" : " / mo";
}

/**
 * The founding-price sentence on a paid card, or null when the plan has none.
 * Wording matches the published pricing copy.
 */
export function foundingPriceNote(
  plan: Pick<Plan, "foundingMonthly" | "foundingLimit" | "foundingLockMonths" | "perSeat">,
): string | null {
  if (!plan.foundingMonthly || !plan.foundingLimit || !plan.foundingLockMonths) return null;
  return `Founding price $${plan.foundingMonthly}${planPriceUnit(plan)} for the first ${plan.foundingLimit} customers, locked for ${plan.foundingLockMonths} months.`;
}

export function isProvider(value: string): value is ProviderId {
  return PROVIDERS.some((p) => p.id === value);
}

export function isModelSource(value: string): value is ModelSource {
  return value === "hosted" || value === "custom" || value === "local" || isProvider(value);
}

export function providerShort(id: ProviderId): string {
  return PROVIDERS.find((p) => p.id === id)?.short ?? id;
}

/** With the company's name, for where someone's code goes: "xAI Grok". */
export function providerLabel(id: ProviderId): string {
  return PROVIDERS.find((p) => p.id === id)?.label ?? id;
}

/**
 * Whether a plan can be had today: the free plan always, a paid one only when
 * this deployment's checkout is open (Paddle and the sandbox both configured).
 */
export function planAvailable(plan: Pick<Plan, "monthly">, checkoutOpen = false): boolean {
  return plan.monthly === 0 || checkoutOpen;
}

/**
 * Why switching straight to a plan must be refused, or null when it may go
 * ahead. A paid plan is never switched to: it comes from a payment that
 * Paddle confirms, so a request made without the UI cannot pick one. With
 * sign-in off every visitor shares one plan, which must never be a paid one.
 */
export function planChangeRefusal(
  plan: Pick<Plan, "name" | "monthly">,
  signInOff: boolean,
): string | null {
  if (plan.monthly === 0) return null;
  if (signInOff) return `${plan.name} can't be chosen while sign-in is off.`;
  return `${plan.name} is bought through checkout, not switched to here.`;
}

/**
 * Whether plans and prices are shown at all. With sign-in off (the public
 * demo) every visitor shares one plan, so a plan picker there would change it
 * for everyone. It shows none.
 */
export function pricingVisible(authEnabled: boolean): boolean {
  return authEnabled;
}

/**
 * Whether Pro and Team are sold on the hosted site. This one word closes and opens the sale: the
 * prices and buttons on every page, and the checkout on the server (`commercialSalesEnabled`).
 * A subscription that exists goes on either way, and Manage billing with it. Self-hosted
 * deployments never sell plans, and founding discounts stay off until their Polar discount IDs
 * are set.
 */
export const paidPlansForSale = false;

export function pricingIntro(forSale: boolean): string {
  const paid = forSale
    ? "Pro is $12 a month. Team is $29 per seat a month, two seats minimum."
    : "Pro and Team are coming soon.";
  return `Hobby is free and open source. You bring your own model key, and Agent Check runs in your own GitHub Actions. ${paid}`;
}

/** The public sentence on /pricing, the landing plans section, and search. */
export const PRICING_INTRO = pricingIntro(paidPlansForSale);

/**
 * What a public pricing card shows. A paid plan that is not for sale keeps what it will hold,
 * without a price or a way to buy it.
 */
export function publicPlanCard(
  plan: Plan,
  forSale: boolean = paidPlansForSale,
): {
  comingSoon: boolean;
  showPrice: boolean;
  blurb: string;
  features: string[];
  cta: string;
} {
  if (plan.monthly > 0 && !forSale) {
    return {
      comingSoon: true,
      showPrice: false,
      blurb: plan.blurb,
      features: plan.features,
      cta: "Coming soon",
    };
  }
  return {
    comingSoon: false,
    showPrice: true,
    blurb: plan.blurb,
    features: plan.features,
    cta: plan.cta,
  };
}
