/**
 * What people see of a Markdown text on GitHub, for a model that reads the same thread: an HTML
 * comment, a link definition used as one, and characters with no look of their own are left out.
 * Someone who asks the bot to work on an issue has read what is shown there, not those.
 */

/** Where a hidden part may begin: at the start of a line a code block, a comment or a definition, elsewhere code or a comment. */
const START = /(?<=^|\n) {0,3}(?:(`{3,}(?![^\n]*`)|~{3,})|<!--|(?=\[[^\]\n]+\]:))|`+|<!--/g;

/** `[//]: # (a comment)`: a link that nothing uses, and so is not shown. */
const DEFINITION =
  /\[[^\]\n]+\]:[ \t]*(?:#|<#?>)[ \t]*(?:\((?:[^()\\]|\\.)*\)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')[ \t]*(?=\n|$)/y;

/** Those with a place in some scripts' words, or that make an emoji, stay: joiners, direction marks and U+FE0F. */
const UNSEEN = /(?![\n\t\u200C-\u200F]|\uFE0F)[\p{Cc}\p{Cf}\p{DI}]/gu;
/** Words need no more than two of them in a row. */
const MANY_JOINERS = /((?:[\u200C-\u200F]|\uFE0F){2})(?:[\u200C-\u200F]|\uFE0F)+/g;

/** A text without the characters nobody sees: a title is no Markdown, so they are all it can hide. */
export const withoutUnseen = (text: string): string =>
  text.replace(UNSEEN, "").replace(MANY_JOINERS, "$1");

/** The end of the code that starts at `from` with `marks`: a block's closing line, or the same number of backticks. */
function codeEnd(text: string, from: number, marks: string, block: boolean): number {
  const close = block
    ? new RegExp(`\\n {0,3}${marks[0]}{${marks.length},}[ \\t]*(?=\\n|$)`, "g")
    : new RegExp(`(?<!\`)\`{${marks.length}}(?!\`)`, "g");
  close.lastIndex = from;
  const found = close.exec(text);
  if (found) return found.index + found[0].length;
  // An open block goes on to the end; a lone backtick is only that.
  return block ? text.length : from;
}

export function shownText(markdown: string): string {
  const text = markdown.replace(/\r\n?/g, "\n");
  let out = "";
  let at = 0;
  const start = new RegExp(START);
  for (let found = start.exec(text); found; found = start.exec(text)) {
    const [token, fence] = found;
    const from = found.index + token.length;
    out += text.slice(at, found.index);
    if (token.endsWith("<!--")) {
      // `<!-->` is a whole one. One that is not closed hides the rest when it starts a line.
      const close = text.indexOf("-->", from - 2);
      const opens = found.index === 0 || text[found.index - 1] === "\n";
      at = close !== -1 ? close + 3 : opens ? text.length : from;
      if (close === -1 && !opens) out += token;
    } else if (fence || token.includes("`")) {
      at = codeEnd(text, from, fence ?? token, Boolean(fence));
      out += text.slice(found.index, at);
    } else {
      DEFINITION.lastIndex = from;
      const hidden = DEFINITION.exec(text);
      // Another definition is a link: it stays, up to its bracket, where the search goes on.
      at = hidden ? from + hidden[0].length : from + 1;
      if (!hidden) out += text.slice(found.index, at);
    }
    start.lastIndex = at;
  }
  return withoutUnseen(out + text.slice(at));
}
