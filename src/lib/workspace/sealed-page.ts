/**
 * The page of a change that still waits is drawn without asking another site for anything.
 *
 * The page check, the pictures before and after, and the preview draw such a page by themselves, as soon as
 * the change is there. What it loads would be loaded before anybody has looked at it. So the page gets what the
 * project holds and what it carries in itself (`data:`, `blob:`), and what it asks other sites for is named, not
 * fetched. Applying the change is the person's word for the rest, and so is "Load them now" in the preview.
 *
 * It takes three things, each for what the others leave open:
 *
 * - A Content-Security-Policy refuses every fetch, by the page's markup, its styles and its scripts.
 * - A policy does not cover a connection the browser opens ahead of time, and Chrome loads `rel="prerender"` in
 *   spite of one. So the page keeps no `<link>`: each becomes a `<basefont>`, which parsers put in the same
 *   place and which does nothing. No `http-equiv` keeps its meaning either: it could send the frame elsewhere.
 *   And no `srcdoc` does, because a page written into a frame of the page's can spell its tags in ways that are
 *   not found here.
 * - A frame can send itself elsewhere, and only the document around it can refuse that. So the page is in a
 *   frame of its own, inside a document that allows no address at all.
 *
 * With "Scripts on", a page's script can still make a `<link>` of its own or a WebRTC connection, and no policy
 * stops those two. The switch is off until the person turns it on, and says so.
 *
 * Pure: tests import it directly.
 */

/**
 * One per session, for the preview's own scripts (picker, error reporter,
 * render probe). The page's markup cannot know it, so with scripts off a
 * Content-Security-Policy that admits only this nonce runs ours and nothing
 * of the page's: no script tag, no inline handler, no javascript: URL, however
 * it is spelled. Stripping them with patterns alone missed `<svg/onload=…>`.
 */
const PREVIEW_NONCE = (() => {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
})();

/** Our own script, carrying the nonce. `\u002f` keeps a literal `</script>` out of this source. */
export function ownScript(body: string): string {
  return `<script nonce="${PREVIEW_NONCE}">${body}<\u002fscript>`;
}

function policyTag(policy: string): string {
  return `<meta http-equiv="Content-Security-Policy" content="${policy}">`;
}

/** The policy for a kept page whose scripts are off. First in the document, so it covers everything after it. */
export function scriptsOffPolicy(): string {
  return policyTag(`script-src 'nonce-${PREVIEW_NONCE}'; object-src 'none'; base-uri 'none'`);
}

/** What a page carries in itself, without another request. */
const OWN = "data: blob:";

/** The policy for the page of a change that waits, and for the document around it. */
function sealedPolicy(runScripts: boolean): string {
  return [
    "default-src 'none'",
    `script-src ${runScripts ? `'unsafe-inline' 'unsafe-eval' ${OWN}` : `'nonce-${PREVIEW_NONCE}'`}`,
    `style-src 'unsafe-inline' ${OWN}`,
    // Media only for scripts: a playlist can be written into the page too, and some players fetch its pieces
    // themselves.
    ...["img", "font", ...(runScripts ? ["media", "connect", "worker"] : [])].map(
      (kind) => `${kind}-src ${OWN}`,
    ),
    // The document written into a frame is `about:srcdoc`, and no frame gets another address.
    "frame-src about:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/** Where the page's doctype starts, past white space and comments, or -1. Goes through them once. */
function doctypeAt(html: string): number {
  const space = /\s*/y;
  for (let at = 0; ;) {
    space.lastIndex = at;
    at += space.exec(html)![0].length;
    if (!html.startsWith("<!--", at)) return /^<!doctype/i.test(html.slice(at, at + 9)) ? at : -1;
    const end = html.indexOf("-->", at + 4);
    if (end < 0) return -1;
    at = end + 3;
  }
}

/**
 * Puts `tag` before anything of the page's own: right after its doctype, else at the very start. A doctype
 * moves ahead of what the page has before it, because a comment can end sooner than it seems to
 * (`<!-->`), and what follows would then be read before `tag`.
 */
export function atDocumentStart(html: string, tag: string): string {
  const at = doctypeAt(html);
  const end = at < 0 ? -1 : html.indexOf(">", at) + 1;
  if (end <= 0) return `${tag}${html}`;
  return `${html.slice(at, end)}${tag}${html.slice(0, at)}${html.slice(end)}`;
}

/** The page of a change that waits: nothing in it acts beside the policy, and the policy comes first. */
export function sealPage(html: string, options: { runScripts?: boolean } = {}): string {
  const runScripts = options.runScripts === true;
  // A page may be about these two names: they get a character that looks the same, or that nobody sees.
  let quiet = html
    .replace(/<link(?=[\s/>])/gi, "<basefont")
    .replace(/http-equiv/gi, (name) => name.replace("-", "\u2011"));
  // A page's script can write a `<link>` into any frame, so with scripts on this would only take frames away.
  if (!runScripts) quiet = quiet.replace(/(src)(doc)/gi, "$1\u2060$2");
  return atDocumentStart(
    quiet,
    `${policyTag(sealedPolicy(runScripts))}<meta http-equiv="x-dns-prefetch-control" content="off">`,
  );
}

const MAX_ADDRESSES = 20;
const MAX_ADDRESS = 400;

/**
 * For our own scripts in a sealed page. Keeps what the page asked other sites for in `outside`. An address on
 * this app's own host is not another site: it is a file or a server the page expects beside it, which no
 * preview has. `ownServer` says that a script asked that server for something. `refused` tells an error that
 * only says a request was refused, which is the preview's doing, from one of the page's.
 */
export const ASKED_OUTSIDE = `
  var outside = [];
  var ownServer = false;
  var here = new URL(document.baseURI).host;
  function asked(address, byScript) {
    var url;
    try { url = new URL(address, document.baseURI); } catch (e) { return; }
    if (!/^(https?|wss?):$/.test(url.protocol)) return;
    if (url.host === here) { ownServer = ownServer || byScript; return; }
    var href = url.href.slice(0, ${MAX_ADDRESS});
    if (outside.length < ${MAX_ADDRESSES} && outside.indexOf(href) < 0) outside.push(href);
  }
  document.addEventListener("securitypolicyviolation", function (e) { asked(e.blockedURI, e.effectiveDirective === "connect-src"); });
  function askedByLinks() {
    Array.prototype.forEach.call(document.querySelectorAll("basefont[href]"), function (link) {
      if (/(^|\\s)(stylesheet|preload|modulepreload|prefetch|prerender|preconnect|dns-prefetch)(\\s|$)/i.test(link.getAttribute("rel") || "")) asked(link.getAttribute("href"), false);
    });
  }
  function refused(msg) {
    return (ownServer || outside.length > 0) && /failed to fetch|network ?error|load failed|content security policy/i.test(msg);
  }`;

/**
 * Passes on what the page's own frame says: the app hears the frame it made, which is the one around it. A page
 * that sends itself elsewhere can no longer say so, and this can.
 */
const RELAY_SCRIPT = `(() => {${ASKED_OUTSIDE}
  addEventListener("message", function (e) { if (e.source === frames[0]) parent.postMessage(e.data, "*"); });
  document.addEventListener("securitypolicyviolation", function () { if (outside.length > 0) parent.postMessage({ type: "aperture-preview-outside", outside: outside }, "*"); });
})();`;

/** What goes into the app's `<iframe srcdoc>` for a sealed page: a document that holds the page in a frame of its own. */
export function sealedFrame(page: string, options: { runScripts?: boolean } = {}): string {
  const srcdoc = page.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return [
    `<!doctype html>${policyTag(sealedPolicy(options.runScripts === true))}`,
    "<style>html,body,iframe{display:block;width:100%;height:100%;margin:0;border:0}body{overflow:hidden}</style>",
    ownScript(RELAY_SCRIPT),
    `<iframe title="The page" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${srcdoc}"></iframe>`,
  ].join("");
}

/** The addresses a frame says its page asked for: what it sends is the page's word, so only real addresses are kept. */
export function outsideAddresses(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const item of value.slice(0, MAX_ADDRESSES)) {
    if (typeof item !== "string" || item.length > MAX_ADDRESS) continue;
    try {
      const url = new URL(item);
      if (/^(https?|wss?):$/.test(url.protocol) && url.host) out.add(url.href);
    } catch {
      // Not an address.
    }
  }
  return [...out];
}

/** The sites of those addresses, each once. */
export function outsideSites(addresses: readonly string[]): string[] {
  return [...new Set(addresses.map((address) => new URL(address).host))];
}
