/**
 * Two privacy modes decide what an external model provider may receive.
 *
 * - `standard` (the default): Aperture runs retrieval itself and sends only
 *   the smallest relevant snippets: files named with @, open tabs and recently
 *   viewed files, each clipped, plus what the agent asks to read.
 * - `enterprise_spec_only`: the model receives only what the person wrote:
 *   their instruction, their earlier messages and Aperture's own system
 *   prompt. Project files, snippets, diffs, selections, tool results, attached
 *   files and pictures are withheld before the request leaves the server.
 *
 * A deployment can lock Enterprise with `APERTURE_PRIVACY_MODE=enterprise_spec_only`.
 * A request may ask for Enterprise, but it can never loosen that lock.
 * No database column: the choice rides on the request, and the lock is config.
 */

export type PrivacyMode = "standard" | "enterprise_spec_only";

/** What the server knows about one outbound model call. */
export type PrivacyScopeState = {
  mode: PrivacyMode;
  /** Company text this turn holds: project files, selections, diffs, attachments. */
  company: string[];
};

export class PrivacyModePolicy {
  static readonly STANDARD: PrivacyMode = "standard";
  static readonly ENTERPRISE: PrivacyMode = "enterprise_spec_only";
  static readonly ENV = "APERTURE_PRIVACY_MODE";

  /** Said in place of withheld company data, so the model and the person know why. */
  static readonly NOTICE =
    "[Withheld: Enterprise spec-only mode. Raw company data is not sent to the model. Work from the specification the person wrote.]";

  /** External agents receive the whole project, so Enterprise refuses them. */
  static readonly EXTERNAL_AGENT_REFUSED =
    "Enterprise spec-only mode is on: external agents receive the project's files, so they are not used. Use Aperture's own agent, or switch to Standard.";

  /** Tab sends the code around the cursor, so Enterprise turns it off. */
  static readonly TAB_REFUSED =
    "Tab is off in Enterprise spec-only mode: it sends the code around the cursor.";

  /** Standard: at most this many open or recent files ride along, each clipped. */
  static readonly STANDARD_AUTO_FILES = 6;
  static readonly STANDARD_AUTO_CLIP = 2400;
  /** Standard: a file attached with @ is clipped to this many characters. */
  static readonly STANDARD_MENTION_CLIP = 4000;

  /** A line of company text this long or longer is withheld wherever it appears. */
  static readonly MIN_LINE = 12;
  /** Any run of company text this long is withheld, even inside a longer line. */
  static readonly WINDOW = 32;

  static parse(value: unknown): PrivacyMode | null {
    if (typeof value !== "string") return null;
    const text = value.trim().toLowerCase();
    if (text === PrivacyModePolicy.STANDARD) return PrivacyModePolicy.STANDARD;
    if (text === PrivacyModePolicy.ENTERPRISE || text === "enterprise")
      return PrivacyModePolicy.ENTERPRISE;
    return null;
  }

  /**
   * The mode for one call. The deployment lock wins; otherwise a request for
   * Enterprise is honored; otherwise Standard.
   */
  static resolve(requested: unknown, deployment: unknown): PrivacyMode {
    if (PrivacyModePolicy.parse(deployment) === PrivacyModePolicy.ENTERPRISE)
      return PrivacyModePolicy.ENTERPRISE;
    if (PrivacyModePolicy.parse(requested) === PrivacyModePolicy.ENTERPRISE)
      return PrivacyModePolicy.ENTERPRISE;
    return PrivacyModePolicy.STANDARD;
  }

  static isEnterprise(mode: PrivacyMode): boolean {
    return mode === PrivacyModePolicy.ENTERPRISE;
  }

  /** Company text from an agent turn: files, the selection, staged diffs, runtime errors. */
  static companyFromAgent(input: {
    files?: ReadonlyArray<{ path: string; content: string }>;
    selection?: { text: string } | null;
    pendingEdits?: ReadonlyArray<{ oldText?: string; newText?: string }>;
    runtime?: string;
    refusals?: readonly string[];
    kept?: readonly string[];
  }): string[] {
    const out: string[] = [];
    for (const file of input.files ?? []) out.push(file.content);
    if (input.selection?.text) out.push(input.selection.text);
    for (const edit of input.pendingEdits ?? []) {
      if (edit.oldText) out.push(edit.oldText);
      if (edit.newText) out.push(edit.newText);
    }
    if (input.runtime) out.push(input.runtime);
    out.push(...(input.refusals ?? []), ...(input.kept ?? []));
    return out.filter((text) => typeof text === "string" && text.length > 0);
  }

  /**
   * Pieces of company text that must not leave: whole texts, lines, and
   * windows of long lines. Short, common lines (a lone brace) are left alone,
   * since they carry nothing of the company and appear in any specification.
   */
  static pieces(company: readonly string[]): string[] {
    const seen = new Set<string>();
    for (const text of company) {
      const whole = text.trim();
      if (whole.length >= PrivacyModePolicy.MIN_LINE && whole.length <= 20_000) seen.add(whole);
      for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (line.length >= PrivacyModePolicy.MIN_LINE && /[A-Za-z0-9]/.test(line)) seen.add(line);
        if (raw.length > PrivacyModePolicy.WINDOW) {
          for (
            let i = 0;
            i + PrivacyModePolicy.WINDOW <= raw.length;
            i += PrivacyModePolicy.WINDOW / 2
          ) {
            const piece = raw.slice(i, i + PrivacyModePolicy.WINDOW);
            if (piece.trim().length >= PrivacyModePolicy.MIN_LINE && /[A-Za-z0-9]/.test(piece))
              seen.add(piece);
          }
          const tail = raw.slice(-PrivacyModePolicy.WINDOW);
          if (tail.trim().length >= PrivacyModePolicy.MIN_LINE) seen.add(tail);
        }
      }
    }
    return [...seen].sort((a, b) => b.length - a.length);
  }

  /** Replace every company piece in `text` with the notice. */
  static redactText(text: string, pieces: readonly string[]): { text: string; withheld: boolean } {
    let next = text;
    let withheld = false;
    for (const piece of pieces) {
      if (piece && next.includes(piece)) {
        next = next.split(piece).join(PrivacyModePolicy.NOTICE);
        withheld = true;
      }
    }
    return { text: next, withheld };
  }
}
