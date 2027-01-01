export type PlanId = "hobby" | "pro" | "team";
export type ProviderId = "grok" | "openai" | "anthropic" | "gemini" | "deepseek";
/** `local`: a model on the person's own machine, called from their browser (see agent/local-model.ts). */
export type ModelSource = "hosted" | "custom" | "local" | ProviderId;

export type Plan = {
  id: PlanId;
  name: string;
  blurb: string;
  hostedTurns: number;
  byokSlots: number;
  tab: boolean;
  tabDaily: number;
  backgroundJobs: number;
  /** Sandbox verification runs per UTC month; 0 means the feature is off for this plan. */
  sandboxRuns: number;
  acp: boolean;
};

export const PLANS: Plan[] = [
  {
    id: "hobby",
    name: "Hobby",
    blurb: "You bring your own model key.",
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

export const paidPlansForSale = false;
export const PRICING_INTRO =
  "Aperture is free and open source. Bring your own model key or use a local model. Run Agent Check in your own GitHub Actions.";
