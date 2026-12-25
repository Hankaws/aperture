/**
 * Keys and passwords told by the name before them: `password: "…"`, `DB_PASSWORD=…`,
 * `process.env.JWT_SECRET || "…"`. In code only a quoted value is one, as a bare value is an
 * expression there. Everything here reads a text once, however long or odd it is.
 */

/** Names whose value is always a secret, also inside a longer one (DB_PASSWORD, clientSecret, STRIPE_SECRET_KEY). */
const STRONG =
  "api[_-]?key|auth[_-]?token|authorization|secret|passwd|password|passphrase|mnemonic|private[_-]?key|access[_-]?token|npm[_-]?token";
/** Names of much else too (`tokens: 3`, `key="row-1"`): their value counts when it looks drawn at random. */
const WEAK = "token|key|pass|pwd|credential|session|signature";
const NAME = String.raw`[\w$-]*(?:${STRONG}|${WEAK})[\w$-]*`;

/** Between a name and its own value. Never `==`, `===`, or the `=>` of a function. */
const DIRECT = [
  // `apiKey: string = "`
  String.raw`\s*:\s*&?[a-z_][\w.<>[\]]{0,40}(?:\s*\|\s*\w{1,20}){0,3}\s*=(?![=>])\s*(?=["'\`])`,
  // `password: `, `password = `, `password := `, `config["password"] = `
  String.raw`(?:["'\`]\])?\s*(?::=|[:=](?![=>]))\s*`,
  // `"password" => `
  String.raw`["']\s*=>\s*`,
].join("|");
/** Before a value that belongs to the name of a variable, and may be something else for another name. */
const BESIDE = [
  // `name: DB_PASSWORD, value: `
  String.raw`["']?,?\s+["']?value["']?\s*[:=]\s*`,
  // What it is without one: `process.env.JWT_SECRET || "…"`, `getenv("JWT_SECRET", "…")`
  String.raw`(?:["'\`)\]]{0,3}\s*(?:\|\||\?\?)|["'\`]\s*,)\s*(?=["'\`])`,
  // `my API key is `
  String.raw`[ \t]+is[ \t]+`,
].join("|");
/**
 * A name and what is before its value. A quoted name counts only where an object key can stand, so
 * `cond ? "new-password" : "x"` does not. What follows a word is looked at first, and what is before
 * a quote only at a quote: long names and long white space are then read once.
 */
const NAMED = new RegExp(
  String.raw`(?:(?<![\w$-])(?=[\w$-]+(?:${DIRECT}|${BESIDE}))|(?=["'])(?<=(?:^|[{,])\s*)(?=(["'])[\w$-]+\1(?:${DIRECT})))` +
    String.raw`(["']?${NAME}["']?)(?:${DIRECT}|(${BESIDE}))`,
  "gim",
);
/** `vercel --token `: the name of an option, with its value after it. */
const OPTION = new RegExp(
  String.raw`(?<![\w$-])(?=--[\w$-]+[ \t]+(?![\s-]))()(--${NAME})[ \t]+()`,
  "gi",
);

const IS_STRONG = new RegExp(`${STRONG}|[a-z0-9][_-](?:pass|pwd)$`, "i");
/** `smtpPass` */
const ENDS_IN_PASS = /[a-z0-9]P(?:ass|wd)$/;
/** `{ user: "…", pass: "…" }`: alone a pass can be anything, and after a user it is a password. */
const IS_PASS = /^(?:pass|pwd)$/i;
const AFTER_USER = /\b(?:user(?:name)?|login|email)["']?\s*[:=][^\n]*\n?[^\n]*$/i;
/** `DB_PASSWORD` */
const IS_VARIABLE = /^[A-Z][A-Z0-9_]*$/;
/** A key that is made to be public. */
const IS_PUBLIC = /publi|(?:pub|site)[_-]?key/i;
/** `Server=db;Password=…;`, one string of code. */
const IN_CONNECTION = /^(?:Password|Pwd|AccountKey|SharedAccessKey)$/;
/** `Authorization: Bearer …`: the secret is what comes after the first word. */
const SCHEME = /(?:Bearer|Basic|Token|Digest|Bot|ApiKey)[ \t]+/iy;

/** A quoted value: the secret is between the quotes, which stay so the line still parses. A text can end before the last one. */
const QUOTED = /(["'`])((?:(?!\1)[^\n\\]|\\.)*)(?:\1|$(?![\s\S]))/y;
/** Quoted, but no secret: a sentence (a label, a message), a variable's name, a place to fill in. */
const NOT_A_SECRET =
  /^(?:[^ ]* ){5,}|^[A-Z]+$|^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^<[^<>]*>$|^\{\{.*\}\}$|^Bearer$/;
/** Some secrets are made of words. */
const IS_PHRASE = /passphrase|mnemonic/i;
const WORDS = /^[a-z]+(?: [a-z]+)*$/;

/** What a bare value does not start with: a flag, a type, a place to fill in, or where the value is read from. */
const ELSEWHERE = String.raw`(?!(?:[Tt]rue|[Ff]alse|[Nn]ull|[Nn]one|undefined|[Ss]tring|[Nn]umber|[Bb]oolean)(?![\w-])|[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?![\w-])|\[redacted|[$%<{]|process\.env|import\.meta|os\.environ)`;
const BARE = new RegExp(String.raw`${ELSEWHERE}[^\s"'\`,;)}\]]{6,}`, "y");
/** In an address the next parameter ends it. */
const PARAMETER = new RegExp(String.raw`${ELSEWHERE}[^\s"'\`?&#<>]{6,}`, "y");
/** In a settings file a value goes on to the end of its line. More than five words are a sentence. */
const REST_OF_LINE = new RegExp(
  String.raw`${ELSEWHERE}[^\s"'\`]{1,200}(?:[ \t]{1,20}(?![#;])[^\s"'\`]{1,200}){0,4}(?<![,;:{}[\]])(?=[ \t]*(?:[\r\n]|$)|[ \t]+[#;])`,
  "y",
);
const SENTENCE = /\S{0,200}[^\s,;}\]](?:[ \t]{1,20}\S{1,200}){5}/y;
const LABEL = / .*\b(?:password|secret|token|key)|\b(?:password|secret|token|key)s?\b.* /i;
/** `form.value` */
const MEMBER = /^[\w$]+(?:\??\.[\w$]+)*$/;
/** In a text, where a password can have a dot too: `read(`, `config.apiKey`, `password`. */
const CODE_IN_TEXT =
  /^[a-z_$][\w$]*(?:\??\.[\w$]+)*(?:\?\.)?\(|^[\w$]+\??\.(?:[\w$]+\??\.)*[\w$]*(?:pass|secret|token|key)[\w$]*$|^(?:password|secret|token|api_?key)s?$/i;
/** `file: ./password.txt`, `- one` */
const ENTRY = /[^\s:]+:(?:\s|$)|-\s/y;
/** What a value drawn at random is made of. It ends where the next name could start. */
const RUN = /[\w+/.~-]{16,}={0,2}/y;

/** Files where a bare value after `password =` is an expression, not the password. */
const CODE_EXT = new Set(
  (
    "ts tsx js jsx mjs cjs mts cts vue svelte astro py go rb java kt kts rs php cs swift dart scala " +
    "c h cc cpp hpp m mm ex exs lua groovy gradle sol sql tf hcl graphql gql prisma proto"
  ).split(" "),
);
/** Pages, with scripts in them. */
const PAGE_EXT = new Set(["html", "htm", "ejs", "hbs", "erb"]);
const SETTINGS_EXT = new Set([
  "yml",
  "yaml",
  "ini",
  "toml",
  "conf",
  "cfg",
  "properties",
  "example",
]);

type Kind = "code" | "page" | "settings" | "text";

function kindOf(path: string | undefined): Kind {
  const base = path?.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  const ext = dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";
  if (dot > 0 && CODE_EXT.has(ext)) return "code";
  if (PAGE_EXT.has(ext)) return "page";
  return SETTINGS_EXT.has(ext) ? "settings" : "text";
}

/** Whether a value looks drawn at random and not written: its letters and digits change places often. */
function looksRandom(value: string): boolean {
  if (value.length < 16 || !/^[\w+/=.~-]+$/.test(value) || /^0x[0-9a-f]{40}$/i.test(value))
    return false;
  const bare = value.replace(/[^A-Za-z0-9]/g, "");
  if ((bare.match(/\d/g)?.length ?? 0) < 2) return false;
  const changes = bare.match(/[a-z](?=[A-Z0-9])|[A-Z](?=[a-z0-9])|\d(?=[A-Za-z])/g)?.length ?? 0;
  return changes >= bare.length / 4;
}

/** What `pattern` finds at `at`. */
function readAt(pattern: RegExp, text: string, at: number): string | undefined {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0];
}

type Found = {
  /** Without the quotes it can have. */
  name: string;
  /** What is before the name, at most a line or two. */
  before: string;
  /** Between the name and its value. */
  between: string;
  /** Whether the value is only near the name (`BESIDE`). */
  beside: boolean;
  /** Where the value starts. */
  at: number;
};

/** Whether the name alone says that its value is a secret. If not, the value has to look like one. */
function tells({ name, before, between, beside }: Found, scheme: string): boolean {
  if (between === "=" && /; ?$/.test(before) && IN_CONNECTION.test(name)) return true;
  if (IS_PASS.test(name)) return AFTER_USER.test(before);
  if (!IS_STRONG.test(name) && !ENDS_IN_PASS.test(name)) return false;
  if (!beside || scheme) return true;
  // `getenv("JWT_SECRET", "…")`, and not `?key=SECRET", "…"` or `JWT_SECRET is required`.
  return (
    IS_VARIABLE.test(name) &&
    !/^\s+is\s/.test(between) &&
    (!/^["'`]\s*,/.test(between) || /["'`]$/.test(before))
  );
}

/**
 * Whether a value stands on the line after its name. A person writes `Password:` above one, and so can a
 * YAML file, if it is no entry of its own. After `API_KEY=` with nothing behind it comes another setting.
 */
function goesOn(text: string, between: string, at: number, kind: Kind): boolean {
  if (kind !== "settings") return between.includes(":");
  return /:[ \t]*\r?\n[ \t]+$/.test(between) && !readAt(ENTRY, text, at);
}

/** The bare value after a name, where it is no expression. */
function bareValue(text: string, found: Found, strong: boolean, kind: Kind): string | undefined {
  const { name, before, between, beside, at } = found;
  if (between === "=") {
    if (/[^\s?&][?&]$/.test(before)) return readAt(strong ? PARAMETER : RUN, text, at);
    if (/; ?$/.test(before) && IN_CONNECTION.test(name)) return readAt(BARE, text, at);
  }
  if (kind === "code") return undefined;
  if (!beside && between.includes("\n") && !goesOn(text, between, at, kind)) return undefined;
  if (!strong) return readAt(RUN, text, at);
  if (kind === "settings") {
    const whole = readAt(REST_OF_LINE, text, at);
    if (whole ? LABEL.test(whole) : readAt(SENTENCE, text, at)) return undefined;
    if (whole && whole.length >= 6) return whole;
  }
  const value = readAt(BARE, text, at) ?? "";
  // In a page's script or in code that is quoted: `password = form.value;`, `token: read(`.
  const next = text[at + value.length] ?? "";
  const expression =
    kind === "page"
      ? /\(/.test(value) || (MEMBER.test(value) && /[;,)\]}]/.test(next))
      : kind === "text" && CODE_IN_TEXT.test(value);
  return expression ? undefined : value;
}

/** Where the secret after a name is. Null when there is none. */
function secretAfter(text: string, found: Found, kind: Kind): { from: number; to: number } | null {
  const { name, at } = found;
  QUOTED.lastIndex = at;
  const quoted = QUOTED.exec(text)?.[2];
  const start = quoted === undefined ? at : at + 1;
  const scheme = /authorization/i.test(name) ? (readAt(SCHEME, text, start) ?? "") : "";
  const from = start + scheme.length;
  const strong = tells(found, scheme);
  if (!strong && IS_PUBLIC.test(name)) return null;
  if (quoted === undefined) {
    const value = bareValue(text, { ...found, at: from }, strong, kind);
    return value && (strong || looksRandom(value)) ? { from, to: from + value.length } : null;
  }
  if (quoted.trim().length < 6 || quoted.length === scheme.length || quoted.includes("${"))
    return null;
  // `PASSWORD: "password"`, the name of a field.
  if (quoted.toLowerCase() === name.toLowerCase()) return null;
  if (NOT_A_SECRET.test(quoted) && !(IS_PHRASE.test(name) && WORDS.test(quoted))) return null;
  return strong || looksRandom(quoted) ? { from, to: start + quoted.length } : null;
}

function withoutValues(text: string, names: RegExp, kind: Kind): string {
  let out = "";
  let last = 0;
  names.lastIndex = 0;
  for (let match = names.exec(text); match; match = names.exec(text)) {
    const [all, , name, beside] = match as unknown as [string, unknown, string, string?];
    const found: Found = {
      name: name.replace(/["']/g, ""),
      before: text.slice(Math.max(0, match.index - 200), match.index),
      between: all.slice(name.length),
      beside: Boolean(beside),
      at: match.index + all.length,
    };
    const secret = secretAfter(text, found, kind);
    if (!secret) continue;
    out += `${text.slice(last, secret.from)}[redacted]`;
    last = names.lastIndex = secret.to;
  }
  return out + text.slice(last);
}

/** Text without the value after each name of a secret. */
export function withoutNamed(text: string, path?: string): string {
  const kind = kindOf(path);
  const named = withoutValues(text, NAMED, kind);
  return named.includes("--") ? withoutValues(named, OPTION, kind) : named;
}
