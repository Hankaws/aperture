/**
 * Who gets a real model on the public demo.
 *
 * The demo host answers from recorded runs. A signed-in person who saved a key,
 * or an endpoint, for the model they picked gets that model instead: their
 * provider bills them, never the operator. Everyone else keeps the recordings.
 * `APERTURE_MODEL=replay` is stronger: there, nobody gets a model.
 */
import { isVisitorUserId, ANONYMOUS_POOL_ID } from "../auth/visitor.ts";
import type { ModelSource, ProviderId } from "../billing/plans.ts";

/** What of an account decides it. `AccountSnapshot` has all of this. */
export type OwnModels = {
  modelSource: ModelSource;
  keys: Record<ProviderId, { set: boolean }>;
  custom: { base: string | null; model: string | null };
};

/** Whether this account can run `source` without anyone else's key. */
export function hasOwnModel(account: OwnModels, source: ModelSource): boolean {
  // The person's own computer answers, from their browser.
  if (source === "local") return true;
  if (source === "custom") return Boolean(account.custom.base && account.custom.model);
  return account.keys[source === "hosted" ? "grok" : source].set;
}

/** "hosted" is the account's own Grok key by another name. */
export function usesKeyOf(source: ModelSource, provider: ProviderId): boolean {
  return source === provider || (source === "hosted" && provider === "grok");
}

/**
 * The model of an account that has just saved `provider`'s key. One that can answer stays the choice.
 * One that cannot is no choice: the key just saved is the one its owner means.
 */
export function sourceAfterKey(account: OwnModels, provider: ProviderId): ModelSource {
  return hasOwnModel(account, account.modelSource) ? account.modelSource : provider;
}

/** Signed in for real: not a visitor's cookie, and not the pool they share. */
export function isSignedInUserId(userId: string): boolean {
  return userId !== ANONYMOUS_POOL_ID && !isVisitorUserId(userId);
}

/** What this server answers Composer from: `replay` for everyone, `demo` for whoever has no model of their own. */
export type AnswerMode = "model" | "demo" | "replay";

/** Whether a send can go out: not yet, not without another try at reading the account, or now. */
export type SendGate = "wait" | "retry" | "open";

/**
 * Who answers a send is known a moment after the editor opens. Pressed before that, it waits. Sent as a
 * guess, it would ask a model the person has no key for, or get a recording in place of their own model.
 */
export function sendGate(now: {
  /** What the server answers from. Null until it has said so. */
  mode: AnswerMode | null;
  /** Whether somebody is signed in is not known yet. */
  sessionPending: boolean;
  signedIn: boolean;
  /** The account: read, still being read, or not to be had just now. */
  account: "read" | "reading" | "failed";
  /** Nothing is open, and the project saved last may still come. */
  opening: boolean;
}): SendGate {
  if (now.mode === "replay") return "open";
  if (now.mode === null || now.sessionPending) return "wait";
  if (!now.signedIn) return "open";
  if (now.account !== "read") return now.account === "failed" ? "retry" : "wait";
  return now.opening ? "wait" : "open";
}

export function answersFromReplay(
  mode: AnswerMode,
  account: OwnModels | null,
  source?: ModelSource,
): boolean {
  if (mode !== "demo") return mode === "replay";
  return !account || !hasOwnModel(account, source ?? account.modelSource);
}
