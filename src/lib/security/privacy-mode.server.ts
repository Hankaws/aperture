import { AsyncLocalStorage } from "node:async_hooks";
import type { ChatMessage } from "@/lib/agent/complete.server";
import {
  PrivacyModePolicy,
  type CompanyIndex,
  type PrivacyMode,
  type PrivacyScopeState,
} from "./privacy-mode.ts";

/**
 * The privacy mode of the model calls made while a server turn runs.
 * Server-only: `AsyncLocalStorage` must not reach the browser bundle.
 */
const scope = new AsyncLocalStorage<PrivacyScopeState>();

export class PrivacyScope {
  static deployment(): string | undefined {
    return typeof process !== "undefined" ? process.env[PrivacyModePolicy.ENV] : undefined;
  }

  static modeFor(requested: unknown): PrivacyMode {
    return PrivacyModePolicy.resolve(requested, PrivacyScope.deployment());
  }

  /**
   * Set the scope for the rest of this call chain. For a helper whose body a
   * check reads from its declaration (`runPrivateChat`), where wrapping it
   * would hide that body. Prefer `run` elsewhere.
   */
  static enter(state: PrivacyScopeState): void {
    scope.enterWith(state);
  }

  /** Run `fn` with this turn's mode and company text visible to every model call inside it. */
  static run<T>(state: PrivacyScopeState, fn: () => T): T {
    return scope.run(state, fn);
  }

  static runForAgent<T>(
    input: Parameters<typeof PrivacyModePolicy.companyFromAgent>[0] & { privacyMode?: unknown },
    fn: () => T,
  ): T {
    return scope.run(
      {
        mode: PrivacyScope.modeFor(input.privacyMode),
        company: PrivacyModePolicy.companyFromAgent(input),
      },
      fn,
    );
  }

  /** Outside any turn, the deployment lock still applies. */
  static current(): PrivacyScopeState {
    return scope.getStore() ?? { mode: PrivacyScope.modeFor(undefined), company: [] };
  }

  static enterpriseNow(requested?: unknown): boolean {
    const stored = scope.getStore();
    const mode = stored ? stored.mode : PrivacyScope.modeFor(requested);
    return (
      PrivacyModePolicy.isEnterprise(mode) ||
      PrivacyScope.modeFor(requested) === "enterprise_spec_only"
    );
  }
}

/** One turn asks many times about the same files: they are cut up once. */
const indexes = new WeakMap<readonly string[], CompanyIndex>();
function indexFor(company: readonly string[]): CompanyIndex {
  let index = indexes.get(company);
  if (!index) indexes.set(company, (index = PrivacyModePolicy.indexOf(company)));
  return index;
}

export class EnterpriseBoundary {
  /**
   * The conversation as an external provider may receive it in Enterprise
   * spec-only mode: of each message what its `spec` allows, and else the notice.
   * Standard returns it unchanged.
   */
  static outbound(messages: ChatMessage[], state: PrivacyScopeState): ChatMessage[] {
    if (!PrivacyModePolicy.isEnterprise(state.mode)) return messages;
    return messages.map((message) => EnterpriseBoundary.one(message, state.company));
  }

  private static one(message: ChatMessage, company: readonly string[]): ChatMessage {
    const { role, spec } = message;
    // A new object, field by field: one that is added to messages later does not go along by itself.
    const next: ChatMessage = {
      role,
      ...(message.cache ? { cache: true } : {}),
      ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}),
    };
    if (role === "assistant") {
      // The model wrote it in this turn, from what this boundary let through: it goes back whole,
      // because Claude wants its signed thoughts and its calls as they were.
      if (spec === true) return { ...next, ...pick(message) };
      if (message.tool_calls?.length)
        next.tool_calls = message.tool_calls.map(({ id, type, function: { name } }) => ({
          id,
          type,
          function: { name, arguments: "{}" },
        }));
    }
    const words =
      role === "tool" || spec === undefined ? null : spec === true ? message.content : spec;
    if (!words) next.content = PrivacyModePolicy.NOTICE;
    else if (role === "user")
      next.content = PrivacyModePolicy.redactText(words, indexFor(company)).text;
    else next.content = words;
    // A picture can show company screens, data or code.
    if (words && message.images?.length)
      next.content = `${next.content}\n\n${PrivacyModePolicy.NOTICE}`;
    return next;
  }
}

/** What a reply of the model's is made of. */
const pick = ({ content, tool_calls, blocks }: ChatMessage): Partial<ChatMessage> => ({
  content,
  ...(tool_calls ? { tool_calls } : {}),
  ...(blocks ? { blocks } : {}),
});
