const CAMEL = /([a-z0-9])([A-Z])/g;
/** Underscores split too: `api_key` and `apiKey` should both reach "api" and "key". */
const NON_TOKEN = /[^a-z0-9]+/;
/**
 * Letters past a to z. Unicode's rules for words cost more, so they are kept for text that has
 * some: a dash or a curly quote (U+2000 to U+2BFF) does not need them.
 */
const OTHER_LETTER = /[\u00c0-\u1fff\u2c00-\uffff]/;
const NON_WORD = /[^\p{L}\p{M}\p{N}]+/u;
/** Written without spaces between words: Thai, Lao, Khmer, Burmese, Chinese and Japanese. */
const UNSPACED =
  /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * Words that carry no signal in a question or in code.
 *
 * "where", "how" and "does" are how people phrase a search, not what they are
 * searching for; "from", "if" and "return" are on nearly every line of code.
 * Left in, they reward long files for being long.
 */
const STOP = new Set(
  (
    "the an and or of to in on at for with by from is are be been it its this that " +
    "these those which what where when how why does do did can may should would will " +
    "my our your their we you they he she not no into than then so if as there here " +
    "each any all some one also only just about before after while use using used " +
    "const let var function return import export default new true false null undefined " +
    "type interface async await else case break"
  ).split(" "),
);

/**
 * Fold common inflections onto one stem: keys/key, plans/plan, saved/save.
 *
 * Deliberately crude. It runs on both the query and the code, so it only needs
 * to be consistent, not linguistically right — "typing" and "type" landing on
 * the same stem matters; whether that stem is a real word does not.
 *
 * Known cost: distinct meanings sometimes share a stem. "settings" reduces to
 * "set", so a question about the settings page also matches every setter call.
 * IDF is what contains it — "set" is on so many chunks that it earns almost no
 * weight, which makes "settings" nearly useless as a search term rather than
 * actively misleading. Not special-cased: an exception list tuned to the words
 * one happens to notice is how a stemmer gets fitted to its own benchmark.
 */
export function stem(token: string): string {
  let t = token;
  if (t.length <= 3) return t;
  if (/ie[sd]$/.test(t) && t.length > 4) t = `${t.slice(0, -3)}y`;
  else if (/(ss|us|is)$/.test(t)) {
    // class, status, analysis: the s is not a plural
  } else if (/(sh|ch|x|z)es$/.test(t)) t = t.slice(0, -2);
  else if (t.endsWith("s")) t = t.slice(0, -1);
  if (t.endsWith("ing") && t.length > 5) t = t.slice(0, -3);
  else if (t.endsWith("ed") && t.length > 4) t = t.slice(0, -2);
  // running -> runn -> run; the doubled consonant is inflection, not stem
  if (/([bdgmnprt])\1$/.test(t)) t = t.slice(0, -1);
  if (t.endsWith("e") && t.length > 3) t = t.slice(0, -1);
  return t;
}

let segmenter: Intl.Segmenter | undefined;

/** Lower-case text as words. A comment or a note is found in the language it is written in. */
function split(text: string): string[] {
  if (!OTHER_LETTER.test(text)) return text.split(NON_TOKEN);
  return text
    .normalize("NFC")
    .split(NON_WORD)
    .flatMap((run) => {
      // A browser without it (Firefox before 125) finds such text only as whole runs.
      if (!UNSPACED.test(run) || typeof Intl.Segmenter !== "function") return run;
      segmenter ??= new Intl.Segmenter(undefined, { granularity: "word" });
      return Array.from(segmenter.segment(run), (part) => part.segment);
    });
}

/** The words of a text that say something, each as its stem. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of split(text.replace(CAMEL, "$1 $2").toLowerCase())) {
    if (raw.length < 2 || raw.length > 40 || STOP.has(raw)) continue;
    // Pure numbers are line numbers, sizes and versions: noise to a search.
    if (/^\d+$/.test(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}
