/**
 * Two privacy modes decide what an external model provider may receive.
 *
 * - `standard` (the default): Aperture runs retrieval itself and sends only
 *   the smallest relevant snippets: files named with @, open tabs and recently
 *   viewed files, each clipped, plus what the agent asks to read.
 * - `enterprise_spec_only`: the model receives only what the person typed,
 *   Aperture's own rules, and what the model itself wrote in the same turn.
 *   A message says of itself what may go (`ChatMessage.spec`), and one that says
 *   nothing is withheld, so a part added later stays here until somebody decides.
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

/** The company's text, cut into what `redactText` looks for. */
export type CompanyIndex = { lines: ReadonlySet<string>; windows: ReadonlySet<string> };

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

  /** Said to the agent, so that it does not ask again and again for what it will not get. */
  static readonly AGENT_RULE =
    "Enterprise spec-only mode is on: you see the person's own messages and nothing of the project. Tools run, but their results are withheld from you, so do not search, read or run anything to learn about it. Do not guess what existing files hold or edit them. Create new files from the specification with propose_edit, an empty search and the whole file as replace, or answer from the specification alone. If the task needs existing code, say so in one sentence and stop.";

  /** A rewrite of selected code needs that code. */
  static readonly INLINE_REFUSED =
    "Inline edit is off in Enterprise spec-only mode: it sends the selected code. Describe the change in Composer, or switch to Standard.";

  /** In place of a reviewer's answer: the change stays as it was. */
  static readonly REVIEW_SKIPPED =
    "Not reviewed: a review sends the changed code, which Enterprise spec-only mode does not.";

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
  /** A longer line is cut into pieces of this length, each found inside other text too. */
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
   * What `text` repeats of the company's: whole lines of `MIN_LINE` or longer, and any run that
   * covers one of the `WINDOW`-long pieces the text was cut into. The second lock on what the
   * person typed: it finds code that was pasted, not everything that could be.
   * Short, common lines (a lone brace) are left alone: any specification has them.
   */
  static indexOf(company: readonly string[]): CompanyIndex {
    const { MIN_LINE, WINDOW } = PrivacyModePolicy;
    const lines = new Set<string>();
    const windows = new Set<string>();
    for (const text of company) {
      for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (line.length < MIN_LINE || !/[A-Za-z0-9]/.test(line)) continue;
        if (line.length <= WINDOW) lines.add(line);
        for (let i = 0; i + WINDOW <= line.length; i += WINDOW / 2)
          windows.add(line.slice(i, i + WINDOW));
        if (line.length > WINDOW) windows.add(line.slice(-WINDOW));
      }
    }
    return { lines, windows };
  }

  /** `text` with the notice in place of each stretch that `index` knows. */
  static redactText(text: string, { lines, windows }: CompanyIndex) {
    const { MIN_LINE, WINDOW } = PrivacyModePolicy;
    if (lines.size === 0 && windows.size === 0) return { text, withheld: false };
    let out = "";
    let from = 0;
    for (let i = 0; i < text.length;) {
      let end = windows.has(text.slice(i, i + WINDOW)) ? i + WINDOW : 0;
      for (let n = Math.min(WINDOW, text.length - i); !end && n >= MIN_LINE; n -= 1)
        if (lines.has(text.slice(i, i + n))) end = i + n;
      if (!end) {
        i += 1;
        continue;
      }
      // On through the rest of the same stretch: windows overlap by half.
      for (let j = i + 1; j <= end && j < text.length; j += 1)
        if (windows.has(text.slice(j, j + WINDOW))) end = Math.max(end, j + WINDOW);
      out += text.slice(from, i) + PrivacyModePolicy.NOTICE;
      from = i = end;
    }
    return { text: out + text.slice(from), withheld: from > 0 };
  }
}
