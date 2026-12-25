/**
 * Keys and passwords told by what they look like, wherever they stand: the forms that services give
 * their keys, the password in an address, a private key. `redact.ts` hides these, and what is told by
 * the name before it. Everything here reads a text once, however long or odd it is.
 */

/** By who gives them out. What is made to be public is not here, such as Stripe's `pk_live_`. */
const SHAPES = [
  // Models: OpenAI, Anthropic, DeepSeek, OpenRouter, xAI, Perplexity, Groq, Hugging Face, Replicate.
  String.raw`(?:sk|xai|pplx)-[\w-]{16,}|gsk_[A-Za-z0-9]{20,}|(?:hf|r8)_[A-Za-z0-9]{30,}`,
  // Google: an API key, an app's secret, the tokens of a sign-in.
  String.raw`AIza[\w-]{20,}|AQ\.[\w-]{20,}|GOCSPX-[\w-]{20,}|ya29\.[\w.-]{20,}|1//0[\w-]{20,}`,
  // GitHub, GitLab.
  String.raw`gh[pour]_[A-Za-z0-9]{20,}|ghs_[\w.-]{20,}|github_pat_\w{20,}`,
  String.raw`gl(?:pat|oas|dt|rt|rtr|cbt|ptt|ft|imt|agent|soat|ffct)-[\w.-]{16,}`,
  // npm, PyPI, RubyGems, Docker.
  String.raw`npm_[A-Za-z0-9]{30,}|pypi-[\w-]{40,}|rubygems_[0-9a-f]{40,}|dckr_[a-z]{3,4}_[\w-]{20,}`,
  // AWS, Vercel, Cloudflare, DigitalOcean, Tailscale, Vault, Doppler.
  String.raw`(?:AKIA|ASIA)[0-9A-Z]{16}|vc[acikpr]_[A-Za-z0-9]{20,}|cf(?:k|ut|at)_[A-Za-z0-9]{40,}`,
  String.raw`do[opr]_v1_[0-9a-f]{40,}|tskey-[\w-]{20,}|hv[brs]\.[\w-]{20,}`,
  String.raw`dp\.(?:pt|st|ct|sa|scim|audit)\.[\w.-]{40,}`,
  // Supabase, Neon, PlanetScale, Databricks.
  String.raw`sb_secret_[\w-]{20,}|sbp_[0-9a-f]{40,}|napi_[A-Za-z0-9]{40,}|npg_[A-Za-z0-9]{12,}`,
  String.raw`pscale_[a-z]{2,5}_[\w.-]{30,}|dapi[0-9a-f]{32,}`,
  // Stripe, Clerk, Paddle, Polar, and what signs their webhooks.
  String.raw`[rs]k_(?:live|test|prod|dev)_\w{16,}|whsec_[\w+/=-]{16,}|pdl_[a-z]{4}_\w{20,}`,
  String.raw`polar_[a-z]{2,4}_[A-Za-z0-9]{20,}`,
  // SendGrid, Resend, Mailgun, Mailchimp.
  String.raw`SG\.[\w-]{16,}\.[\w-]{16,}|re_[A-Za-z0-9]{6,}_[A-Za-z0-9]{16,}`,
  String.raw`key-[0-9a-f]{32,}|[0-9a-f]{32}-us\d{1,2}`,
  // Slack, Discord, Telegram, Linear, Notion, Figma, Airtable, Shopify.
  String.raw`xox[a-z]-[\w-]{10,}|xapp-[\w-]{10,}|[MNO][\w-]{23,27}\.[\w-]{6}\.[\w-]{27,}`,
  String.raw`(?:bot)?\d{8,10}:AA[\w-]{32,}|lin_[a-z]{3,5}_[A-Za-z0-9]{30,}|ntn_[A-Za-z0-9]{30,}`,
  String.raw`figd_[\w-]{20,}|pat[A-Za-z0-9]{14}\.[0-9a-f]{40,}|shp[a-z]{2,3}_[A-Za-z0-9]{30,}`,
  // Sentry, Grafana, PostHog.
  String.raw`sntry[a-z]_[\w+/=-]{20,}|glsa_\w{20,}|glc_[\w+/=-]{20,}|phx_[A-Za-z0-9]{30,}`,
  // A JSON Web Token, whoever made it: a session, or a database's service key.
  String.raw`(?<![\w-])eyJ[\w-]{10,}(?:\.[\w-]*){2,4}`,
  String.raw`(?<=[Bb]earer[ \t]{1,9})[\w.~+/-]{20,}=*`,
];
/** None of them is shorter, and most words are: those are passed over at once. */
const KEYS = new RegExp(String.raw`\b(?=[\w.:+/=~-]{15})(?:${SHAPES.join("|")})\b`, "g");

/** Who has one of these can post to that channel. */
const WEBHOOKS =
  /(https:\/\/(?:hooks\.slack\.com\/\w+|(?:\w+\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+)\/)[\w/-]+/g;

/** The password in an address: `postgres://app:<password>@host`. One that is put together there is no secret yet. */
const IN_ADDRESS = /(:\/\/([^\s:/?#@"'`<>]*):)(?![$*{[]|%(?![0-9a-f]{2}))([^\s/@"'`<>]{4,})(?=@)/gi;
/** `curl -u app:<password>` */
const TO_CURL =
  /(\bcurl [^\n]{0,200}?(?:-u|--user)[ =]["']?[^\s:"'$]{0,80}:)(?![$*{[<])([^\s"']{4,})/g;
/** What stands there in an example, and in a database on one's own computer. */
const ANYBODYS =
  /^(?:pass|password|postgres|root|admin|secret|test|example|change[_-]?me|your[_-]?password|x+)$/i;

/** Text without the keys and passwords in it that can be told by their form. */
export function withoutKeys(text: string): string {
  return text
    .replace(KEYS, "[redacted]")
    .replace(WEBHOOKS, "$1[redacted]")
    .replace(IN_ADDRESS, (all, before: string, user: string, password: string) =>
      password === user || ANYBODYS.test(password) ? all : `${before}[redacted]`,
    )
    .replace(TO_CURL, "$1[redacted]");
}

const KIND = String.raw`[A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----`;
const FIRST = new RegExp(`-----BEGIN ${KIND}`, "g");
const LAST = new RegExp(`-----END ${KIND}`, "g");
/** Between two lines of a key. In a JSON file or a variable the end of a line is written out, as `\n`. */
const GAP = String.raw`(?:\s|\\[rn])+`;
const LINE = "[A-Za-z0-9+/=]";
const HEADER = String.raw`[\w-]{1,30}: [^\n\\]{0,120}(?:\n|\\n)`;
/** A key that was cut off has one end only: its lines after the first one, or before the last. */
const CUT = new RegExp(
  [
    String.raw`(-----BEGIN ${KIND}${GAP}(?:${HEADER}(?:${GAP})?){0,5})(${LINE}{40,}(?:${GAP}${LINE}{40,})*(?:${GAP}${LINE}+(?![^\s\\"'\`]))?)`,
    // Read backwards from its last line.
    String.raw`-----END (?<=(${LINE}{40,}(?:${GAP}${LINE}{40,})*(?:${GAP}${LINE}+)?)(${GAP})-----END )${KIND}`,
  ].join("|"),
  "g",
);

/**
 * Text without its private keys, each from its first line to its last. With `keepLines` as many lines
 * stay, so that what is said about a line of the file still holds.
 */
export function withoutPrivateKeys(text: string, keepLines = false): string {
  if (!text.includes("PRIVATE KEY")) return text;
  const hidden = (key: string) =>
    `[redacted private key]${keepLines ? "\n".repeat(key.split("\n").length - 1) : ""}`;
  let whole = "";
  let at = 0;
  FIRST.lastIndex = 0;
  for (let match = FIRST.exec(text); match; match = FIRST.exec(text)) {
    LAST.lastIndex = FIRST.lastIndex;
    if (!LAST.test(text)) break;
    whole += text.slice(at, match.index) + hidden(text.slice(match.index, LAST.lastIndex));
    at = FIRST.lastIndex = LAST.lastIndex;
  }
  whole += text.slice(at);
  let out = "";
  at = 0;
  for (const { index, 0: all, 1: first, 2: after, 3: before, 4: gap } of whole.matchAll(CUT)) {
    const to = after ? index + all.length : index - gap!.length;
    const from = after ? index + first!.length : to - before!.length;
    out += whole.slice(at, from) + hidden(whole.slice(from, to));
    at = to;
  }
  return out + whole.slice(at);
}
