import { AsyncLocalStorage } from "node:async_hooks";
import type { ChatMessage } from "@/lib/agent/complete.server";
import { PrivacyModePolicy, type PrivacyMode, type PrivacyScopeState } from "./privacy-mode.ts";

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

/** Markers of context Aperture builds from the project, dropped whole in Enterprise. */
const PROJECT_CONTEXT = [
  "Workspace files:",
  "Repo map:",
  "Auto-context (open tabs",
  "Attached with @:",
  "Attached @codebase:",
  "Selected code:",
  "Surrounding file (for context",
  "PREFIX:",
];

function redactDeep(value: unknown, pieces: readonly string[]): unknown {
  if (typeof value === "string") return PrivacyModePolicy.redactText(value, pieces).text;
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, pieces));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = redactDeep(item, pieces);
    return out;
  }
  return value;
}

export class EnterpriseBoundary {
  /**
   * The conversation as an external provider may receive it in Enterprise
   * spec-only mode. Standard returns it unchanged.
   */
  static outbound(messages: ChatMessage[], state: PrivacyScopeState): ChatMessage[] {
    if (!PrivacyModePolicy.isEnterprise(state.mode)) return messages;
    const pieces = PrivacyModePolicy.pieces(state.company);
    return messages.map((message) => EnterpriseBoundary.one(message, pieces));
  }

  static outboundText(text: string, state: PrivacyScopeState): string {
    if (!PrivacyModePolicy.isEnterprise(state.mode)) return text;
    return EnterpriseBoundary.text(text, PrivacyModePolicy.pieces(state.company));
  }

  private static text(text: string, pieces: readonly string[]): string {
    if (PROJECT_CONTEXT.some((marker) => text.includes(marker))) return PrivacyModePolicy.NOTICE;
    return PrivacyModePolicy.redactText(text, pieces).text;
  }

  private static one(message: ChatMessage, pieces: readonly string[]): ChatMessage {
    const next: ChatMessage = { ...message };
    if (message.role === "tool") {
      next.content = PrivacyModePolicy.NOTICE;
    } else if (typeof message.content === "string") {
      next.content = EnterpriseBoundary.text(message.content, pieces);
    }
    // A picture can show company screens, data or code.
    if (message.images?.length) {
      delete next.images;
      next.content = [next.content ?? "", PrivacyModePolicy.NOTICE].filter(Boolean).join("\n\n");
    }
    if (message.tool_calls?.length) {
      next.tool_calls = message.tool_calls.map((call) => ({
        ...call,
        function: {
          ...call.function,
          arguments: PrivacyModePolicy.redactText(call.function.arguments, pieces).text,
        },
      }));
    }
    if (message.blocks?.length) {
      next.blocks = message.blocks.map((block) =>
        // The provider checks its signature on a thought; a changed thought is dropped instead.
        block.type === "thinking" || block.type === "redacted_thinking"
          ? block
          : (redactDeep(block, pieces) as typeof block),
      );
    }
    return next;
  }
}
