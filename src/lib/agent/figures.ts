/**
 * What a run used: tokens, their price, retries and time, for each model it asked. These
 * are the providers' own numbers, added up while the run goes on. Where a provider says
 * nothing, or a reply breaks off before it does, the figures say that too.
 *
 * Shared by the server, which runs most models, and the browser, which runs one on the
 * person's own computer.
 */
import type { Completion, CompletionCfg } from "./complete.server";
import type { LoopHost } from "./loop";
import { isProvider, type ProviderId } from "../billing/plans.ts";
import { isRecord } from "../guards.ts";
import { listPrice } from "./prices.ts";
import { failureOf, nextFor } from "./provider-failure.ts";
import type { TokenUsage } from "./usage.ts";

export type ModelFigures = {
  /** "local" is a model on the person's own computer, "agent" an outside agent. */
  provider: ProviderId | "custom" | "local" | "agent";
  model: string;
  calls: number;
  /** Of `calls`, those that asked again after the provider was busy or had a fault. */
  retries: number;
  input: number;
  /** Of `input`, what the provider had in its cache. */
  cached: number;
  output: number;
  /** Calls that may have used something the provider did not tell, or not to the end. */
  unreported: number;
  /** Dollars for what was reported, or null when nobody says what this model costs. */
  usd: number | null;
};

export type RunFigures = {
  models: ModelFigures[];
  /** How long it took. */
  ms?: number;
};

type Asked = Pick<ModelFigures, "provider" | "model">;

type Call = Asked & {
  retry: boolean;
  usage?: TokenUsage;
  usd: number | null;
  /** Nothing is missing from `usage`. */
  told: boolean;
};

const NOTHING = { calls: 0, retries: 0, input: 0, cached: 0, output: 0, unreported: 0, usd: 0 };

/** Puts rows about the same model together. */
export function addUp(rows: ModelFigures[]): ModelFigures[] {
  const sums: ModelFigures[] = [];
  for (const { provider, model, usd, ...counts } of rows) {
    let sum = sums.find((each) => each.provider === provider && each.model === model);
    if (!sum) sums.push((sum = { provider, model, ...NOTHING }));
    for (const key of Object.keys(counts) as Array<keyof typeof counts>) sum[key] += counts[key];
    sum.usd = sum.usd === null || usd === null ? null : sum.usd + usd;
  }
  return sums;
}

/** Several turns, or several runs, as one. */
export function together(each: Array<RunFigures | undefined>): RunFigures | undefined {
  const known = each.filter((one) => one !== undefined);
  if (!known.length) return undefined;
  return {
    models: addUp(known.flatMap(({ models }) => models)),
    ms: known.reduce((sum, { ms = 0 }) => sum + ms, 0),
  };
}

const rowOf = ({ provider, model, retry, usage, usd, told }: Call): ModelFigures => ({
  provider,
  model,
  calls: 1,
  retries: retry ? 1 : 0,
  input: usage?.input ?? 0,
  cached: usage?.cached ?? 0,
  output: usage?.output ?? 0,
  unreported: told ? 0 : 1,
  usd,
});

/** An outside agent's run. It may say what that cost, but the protocol has no settled way to say more. */
export const agentFigures = (model: string, usd: number | null) =>
  rowOf({ provider: "agent", model, retry: false, usd, told: false });

export type Meter = {
  models: () => ModelFigures[];
  /** One more call to a model, and what becomes of it. */
  call: (
    asked: Asked,
    retry: boolean,
  ) => Promise<{
    used: (usage: TokenUsage) => void;
    /** "whole": it has said all it will say. "cut": it broke off. "free": nothing was used. */
    end: (how: "whole" | "cut" | "free") => Promise<void>;
  }>;
};

/**
 * Keeps the figures of one run. `changed` hears of every call that starts or ends, and of
 * its first numbers in between, so that a run that is stopped, or whose server goes down,
 * has told what it knew. No call goes out before it has been told.
 */
export function newMeter(
  changed: (models: ModelFigures[]) => void | Promise<void> = () => undefined,
  before: ModelFigures[] = [],
): Meter {
  const calls: Call[] = [];
  const models = () => addUp([...before, ...calls.map(rowOf)]);
  const tell = async () => changed(models());
  return {
    models,
    async call(asked, retry) {
      const call: Call = { ...asked, retry, usd: 0, told: false };
      calls.push(call);
      await tell();
      return {
        used(usage) {
          const first = !call.usage;
          call.usage = usage;
          // A longer name for the model that was asked is still that model.
          if (usage.model && !usage.model.startsWith(asked.model)) call.model = usage.model;
          // Another server may use a provider's name for a model, and ask for something else.
          const listed = isProvider(asked.provider) ? listPrice(call.model, usage) : null;
          call.usd = asked.provider === "local" ? 0 : (usage.usd ?? listed);
          if (first) void tell();
        },
        end(how) {
          call.told = how === "free" || (how === "whole" && Boolean(call.usage));
          return tell();
        },
      };
    },
  };
}

/**
 * Counts every call a model gets. This goes around the model itself, inside retries, limits
 * and saved steps: what is asked again counts again, and what never left does not count.
 */
export function measuredHost(
  host: LoopHost,
  meter: Meter,
  asked: (cfg: CompletionCfg) => Asked,
): LoopHost {
  /** How long the conversation was that a call just failed with, if it may be sent again. */
  let failedWith = 0;
  async function measured(
    cfg: CompletionCfg,
    messages: unknown[],
    send: (cfg: CompletionCfg) => Promise<Completion>,
  ) {
    if (cfg.provider === "replay") return send(cfg);
    const { used, end } = await meter.call(asked(cfg), messages.length === failedWith);
    failedWith = 0;
    let reply: Completion;
    try {
      reply = await send({ ...cfg, onUsage: used });
    } catch (error) {
      const next = nextFor(error);
      if (next.again) failedWith = messages.length;
      await end(!next.billed ? "free" : failureOf(error) === "declined" ? "whole" : "cut");
      throw error;
    }
    if (reply.usage) used(reply.usage);
    await end("whole");
    return reply;
  }
  return {
    ...host,
    complete: (cfg, messages, ...rest) =>
      measured(cfg, messages, (own) => host.complete(own, messages, ...rest)),
    completeStreaming: (cfg, messages, ...rest) =>
      measured(cfg, messages, (own) => host.completeStreaming(own, messages, ...rest)),
  };
}

const amount = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;

/** Figures that were saved or sent, taken in only as far as they can be true. */
export function figuresFrom(value: unknown): RunFigures | undefined {
  if (!isRecord(value) || !Array.isArray(value.models)) return undefined;
  const models = value.models
    .slice(0, 20)
    .filter(isRecord)
    .flatMap((row): ModelFigures[] => {
      const provider = String(row.provider);
      const model = typeof row.model === "string" ? row.model.trim().slice(0, 120) : "";
      const known = isProvider(provider) || /^(custom|local|agent)$/.test(provider);
      if (!known || !model) return [];
      return [
        {
          provider: provider as ModelFigures["provider"],
          model,
          calls: amount(row.calls),
          retries: amount(row.retries),
          input: amount(row.input),
          cached: amount(row.cached),
          output: amount(row.output),
          unreported: amount(row.unreported),
          usd: typeof row.usd === "number" ? amount(row.usd) : null,
        },
      ];
    });
  if (!models.length) return undefined;
  const ms = amount(value.ms);
  return { models, ...(ms ? { ms } : {}) };
}
