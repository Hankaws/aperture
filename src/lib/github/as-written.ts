/**
 * Words nobody wrote as Markdown, such as a compiler's message or a file's
 * name, as the Markdown that shows them as they are. Put into a comment as they
 * come, `Promise<string>` loses its `<string>` (GitHub drops a tag it does not
 * know), `src/__tests__/cart.ts` turns bold and loses its underscores, and
 * `@ts-expect-error` or `#333` links to, and tells, whoever has that name or
 * whatever has that number. So markup is escaped, and what GitHub would link
 * stands in code, where it does not. What is in backticks already stays code.
 */
const HTML: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };

/**
 * Code, or an address, which stay as they are; a name or a number GitHub links (not one in a path);
 * a character of markup. Two pieces of code that touch would read as one, so neither is one then.
 */
const SPECIAL =
  /((?<!`)`[^`\n]+`(?![`@#])|https?:\/\/[^\s<>`|]+)|(?<![\w./])(@[A-Za-z0-9](?:[\w./-]*\w)?|#\d+\b)(?!`)|[&<>\\`*_[\]~]/g;

export function asWritten(text: string): string {
  return text.replace(SPECIAL, (part: string, kept?: string, linked?: string) =>
    kept ? kept : linked ? `\`${linked}\`` : (HTML[part] ?? `\\${part}`),
  );
}

/** The same on one line, in a table's cell, where a pipe would end the cell. */
export function asCell(text: string): string {
  return asWritten(text.replace(/\s+/g, " ").trim()).replace(/\|/g, "\\|");
}
