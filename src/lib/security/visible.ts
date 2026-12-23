/** A variation selector that only turns a character into its emoji, as in ✔️. */
const HIDDEN = /((?<=\P{DI})\uFE0F)|[\p{Cc}\p{Cf}\p{DI}\u2028\u2029]/gu;

/**
 * Text for someone who decides by it. Characters that reorder or hide text could
 * make one request look like another, or carry something along, so they are spelled out.
 */
export function visible(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(HIDDEN, (char, emoji?: string) =>
      emoji || char === "\n" || char === "\t" ? char : `\\u{${char.codePointAt(0)!.toString(16)}}`,
    );
}
