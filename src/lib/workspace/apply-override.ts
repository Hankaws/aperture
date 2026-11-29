import type { NextAction } from "./next-action.ts";

/**
 * Apply anyway: keeping a change whose checks came back red, asked once. It is
 * for someone signed in, working on their own code. The signed-out demo shows a
 * red check as a hard stop instead: Apply is blocked and Send back is the way on.
 */
export class ApplyOverride {
  /** Whether Apply anyway is on screen at all: only for a signed-in person, never while the session loads. */
  static offered(user: unknown): boolean {
    return Boolean(user);
  }

  /** The next step on a red check, without its Apply anyway when the override is not offered. */
  static gate(next: NextAction, offered: boolean): NextAction {
    if (offered || next.kind !== "fix" || next.altKind !== "apply") return next;
    const { altKind: _altKind, altCta: _altCta, ...rest } = next;
    return { ...rest, detail: "Send it back to Composer to fix." };
  }

  /** What Ctrl/Cmd+Enter says on a red check: the override is named only where there is one. */
  static heldMessage(offered: boolean): string {
    return offered
      ? "A check is red. Send it back, or choose Apply anyway in Composer."
      : "A check is red. Send it back to fix it.";
  }
}
