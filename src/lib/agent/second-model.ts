/**
 * A project's second model. It goes on with a run when the first one cannot answer:
 * it is busy, down, out of reach, or its account cannot pay. The project's code then
 * goes to another provider, so there is none unless the owner picked one, and the run
 * says that it was used.
 */
import type { Completion, CompletionCfg } from "./complete.server";
import type { LoopHost } from "./loop";
import { seesImages } from "./images.ts";
import { failureOf, nextFor, ProviderFailure, type FailureKind } from "./provider-failure.ts";
import { MIN_STEP_MS, StepTimeExpired } from "./turn-budget.ts";
import { providerLabel } from "../billing/plans.ts";

/** "hosted" is Grok by another name, and the server cannot reach a model on the person's computer. */
export const SECOND_SOURCES = [
  "grok",
  "openai",
  "anthropic",
  "gemini",
  "deepseek",
  "custom",
] as const;
export type SecondSource = (typeof SECOND_SOURCES)[number];

export const secondModelLabel = (source: SecondSource) =>
  source === "custom" ? "Custom endpoint" : providerLabel(source);

export type SecondModel = {
  /** What the project has now. Asked before every step, so that turning it off counts at once. */
  chosen: () => Promise<SecondSource | null>;
  /**
   * Its key, limits and prices, or why it cannot be used. The host calls `sending` when a
   * request passes them all and is about to leave.
   */
  open: (
    source: SecondSource,
    sending: () => void,
  ) => Promise<{ cfg: CompletionCfg; host: LoopHost } | { error: string }>;
};

/** Why the first model could not go on, for each failure that may be handed over. */
const WHY: Partial<Record<FailureKind, string>> = {
  busy: "was busy",
  fault: "had a fault",
  unreachable: "could not be reached",
  untrusted: "could not be reached safely",
  credit: "was out of credit or at a spending limit",
};

type InUse = {
  source: SecondSource;
  cfg: CompletionCfg;
  host: LoopHost;
  /** "xAI Grok was busy" */
  why: string;
  /** This step's request passed every limit and left. */
  leaving: boolean;
  /** Code has reached it, in this step or an earlier one. */
  reached: boolean;
};

/** As a sentence names it: a custom endpoint by its address, which is where the code goes. */
const nameOf = ({ provider, base }: CompletionCfg): string =>
  provider === "custom" || provider === "replay"
    ? base
      ? new URL(base).host
      : provider
    : providerLabel(provider);

const tookOver = ({ why, cfg }: InUse) =>
  `${why}, so ${nameOf(cfg)}, this project's second model, went on with this run. Your code was sent to ${nameOf(cfg)} too.`;
const couldNot = ({ why, cfg }: InUse) =>
  `${why}, and ${nameOf(cfg)}, this project's second model, could not take over.`;

/**
 * Wrap this around the first model's host outside its retries: the second model is only
 * asked once those are used up. `said` hears at once that code leaves for it; the reply or
 * the failure carries the same note.
 */
export function secondModelHost(
  first: LoopHost,
  second: SecondModel,
  deadline: number,
  said: (note: string) => void = () => undefined,
): LoopHost {
  let using: InUse | null = null;

  /** Opens the second model for a run whose first one failed with `error`, or throws that error. */
  async function takeOver(
    error: ProviderFailure,
    cfg: CompletionCfg,
    images: boolean,
    signal?: AbortSignal,
  ) {
    const source = await second.chosen().catch(() => null);
    signal?.throwIfAborted();
    if (!source) throw error;
    const refuse = (why: string): never => {
      error.note = `This project's second model could not take over. ${why}`;
      throw error;
    };
    if (source === cfg.provider) refuse("It is the same as the first.");
    if (images && !seesImages(source)) refuse("It cannot see the attached images.");
    if (deadline - Date.now() < MIN_STEP_MS) refuse("There was no time left for it.");
    let told = false;
    const opened = await second.open(source, () => {
      next.leaving = true;
      if (!told) said(tookOver(next));
      told = true;
    });
    signal?.throwIfAborted();
    if ("error" in opened) return refuse(opened.error);
    // Opening the backup may have used up the time reserved for its first call.
    if (deadline - Date.now() < MIN_STEP_MS) refuse("There was no time left for it.");
    const why = `${nameOf(cfg)} ${WHY[error.kind]}`;
    const next: InUse = { ...opened, source, why, leaving: false, reached: false };
    return next;
  }

  async function step(
    cfg: CompletionCfg,
    images: boolean,
    signal: AbortSignal | undefined,
    ask: (host: LoopHost, cfg: CompletionCfg) => Promise<Completion>,
  ): Promise<Completion> {
    // Turned off or changed since the last step: back to the model the person picked.
    if (using) {
      const source = await second.chosen().catch(() => null);
      signal?.throwIfAborted();
      if (source !== using.source) using = null;
      if (deadline - Date.now() < MIN_STEP_MS) throw new StepTimeExpired();
    }
    if (!using) {
      try {
        return await ask(first, cfg);
      } catch (error) {
        const may = error instanceof ProviderFailure && nextFor(error).second && !signal?.aborted;
        if (!may) throw error;
        using = await takeOver(error, cfg, images, signal);
      }
    }
    const now = using;
    now.leaving = false;
    try {
      const reply = await ask(now.host, now.cfg);
      now.reached = true;
      return { ...reply, note: tookOver(now) };
    } catch (error) {
      if (now.leaving && !["unreachable", "untrusted"].includes(failureOf(error)))
        now.reached = true;
      if (error instanceof ProviderFailure) error.note = (now.reached ? tookOver : couldNot)(now);
      throw error;
    }
  }

  return {
    ...first,
    complete: (cfg, messages, useTools, signal, tools) =>
      step(cfg, hasImages(messages), signal, (host, own) =>
        host.complete(own, messages, useTools, signal, tools),
      ),
    completeStreaming: (cfg, messages, useTools, onText, signal, tools) =>
      step(cfg, hasImages(messages), signal, (host, own) =>
        host.completeStreaming(own, messages, useTools, onText, signal, tools),
      ),
  };
}

const hasImages = (messages: Array<{ images?: unknown[] }>) =>
  messages.some((message) => message.images?.length);
