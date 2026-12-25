import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ASKED_OUTSIDE,
  atDocumentStart,
  outsideAddresses,
  outsideSites,
  sealedFrame,
  sealPage,
} from "./sealed-page.ts";

/** The policy a document starts with, as directive → what it allows. */
function policyOf(html: string): Map<string, string[]> {
  const content =
    /^(?:<!doctype[^>]*>)?<meta http-equiv="Content-Security-Policy" content="([^"]+)">/i.exec(
      html,
    );
  assert.ok(content, `the policy is not first: ${html.slice(0, 160)}`);
  return new Map(
    content[1]!.split("; ").map((directive) => {
      const [name, ...allowed] = directive.split(" ");
      return [name!, allowed];
    }),
  );
}

test("a sealed page and the document around it may fetch from nowhere, with scripts off and on", () => {
  for (const runScripts of [false, true]) {
    const page = sealPage("<!doctype html><html><body>hi</body></html>", { runScripts });
    for (const html of [page, sealedFrame(page, { runScripts })]) {
      const policy = policyOf(html);
      // What a directive does not name falls back to this one.
      assert.deepEqual(policy.get("default-src"), ["'none'"]);
      // These two do not fall back.
      assert.deepEqual(policy.get("base-uri"), ["'none'"]);
      assert.deepEqual(policy.get("form-action"), ["'none'"]);
      // A frame's own document, and no address a frame could be sent to.
      assert.deepEqual(policy.get("frame-src"), ["about:"]);
      for (const [name, allowed] of policy)
        for (const source of allowed)
          assert.match(
            source,
            /^(data:|blob:|about:|'none'|'unsafe-inline'|'unsafe-eval'|'nonce-[0-9a-f]{32}')$/,
            `${name} lets the page reach ${source}`,
          );
      assert.equal(
        policy.get("script-src")!.includes("'unsafe-inline'"),
        runScripts,
        "a page's own scripts run only when the person turned them on",
      );
      // Some players fetch the pieces of a playlist themselves, also of one written into the page.
      assert.equal(policy.has("media-src"), runScripts, "without scripts there is nothing to play");
    }
  }
});

test("a sealed page has no link and no http-equiv of its own left, however they are written", () => {
  const page = [
    "<!doctype html><html><head>",
    '<link rel="preconnect" href="https://a.example">',
    "<LINK\nrel=prerender href=https://b.example>",
    "<link/rel=dns-prefetch/href=https://c.example>",
    '<link rel="pre&#99;onnect" href="https://d.example">',
    '<meta title=">" http-equiv=refresh content="0;url=https://e.example">',
    '<meta HTTP-EQUIV="x-dns-prefetch-control" content="on">',
    '<meta name="color-scheme" content="dark">',
    "</head><body><linked-card>stays</linked-card><p>Use http-equiv with care.</p></body></html>",
  ].join("");
  const sealed = sealPage(page);
  assert.doesNotMatch(sealed, /<link[\s/>]/i);
  assert.equal((sealed.match(/<basefont/g) ?? []).length, 4, "each keeps its place");
  assert.match(
    sealed,
    /<basefont rel="preconnect" href="https:\/\/a\.example">/,
    "and its address",
  );
  // Ours are the policy and the switch for early name lookups, before anything of the page's.
  const own = sealed.match(/http-equiv="[^"]+"/gi) ?? [];
  assert.deepEqual(own, [
    'http-equiv="Content-Security-Policy"',
    'http-equiv="x-dns-prefetch-control"',
  ]);
  assert.ok(sealed.lastIndexOf('http-equiv="') < sealed.indexOf("<html>"));
  assert.match(sealed, /<meta name="color-scheme" content="dark">/, "other metas work as before");
  assert.match(sealed, /<linked-card>stays<\/linked-card>/);
  assert.match(sealed, /Use http\u2011equiv with care\./, "a page about it still reads the same");
});

test("a page cannot hide a link in a frame of its own", () => {
  // Spelled with character references, which only the frame's own document reads: nothing here can find it.
  const page = `<p>About srcdoc</p><iframe srcdoc="&lt;li&#110;k rel=preconnect href=https://a.example&gt;">`;
  const off = sealPage(page);
  assert.doesNotMatch(off, /srcdoc/i, "with scripts off, no frame of the page's has a document");
  assert.match(off, /About src\u2060doc/, "and a page about it still reads the same");
  assert.match(
    sealPage(page, { runScripts: true }),
    /<iframe srcdoc=/,
    "a page's script can write a link anyway, so there its frames stay",
  );
});

test("the policy comes before anything of the page's, also after a comment that ends early", () => {
  const at = (html: string) => atDocumentStart(html, "[policy]");
  assert.equal(at("<!DOCTYPE html>\n<p>x</p>"), "<!DOCTYPE html>[policy]\n<p>x</p>");
  assert.equal(at("<p>x</p>"), "[policy]<p>x</p>");
  assert.equal(
    at("<!-- note -->\n<!doctype html><p>x</p>"),
    "<!doctype html>[policy]<!-- note -->\n<p>x</p>",
  );
  // A browser ends this comment at its first `>`, so the picture is markup and no comment.
  const early = at("<!--><img src=x>--><!doctype html><p>x</p>");
  assert.equal(early, "<!doctype html>[policy]<!--><img src=x>--><p>x</p>");
  // No doctype: as written, with the policy first.
  assert.equal(at("<!-- never ends <!doctype html>"), "[policy]<!-- never ends <!doctype html>");
  assert.equal(at("<!doctype html"), "[policy]<!doctype html");
  assert.equal(at(""), "[policy]");
});

test("a page that opens with many comments is read once", () => {
  // The pattern this replaced took twice as long for each comment more: 40 of them would never end.
  const page = `${"<!-- licence -->\n".repeat(5_000)}<p>x</p>`;
  assert.equal(atDocumentStart(page, "[policy]"), `[policy]${page}`);
  const spaced = `${" \n".repeat(50_000)}<!doctype html><p>x</p>`;
  assert.ok(atDocumentStart(spaced, "[policy]").startsWith("<!doctype html>[policy]"));
});

test("the document around a page holds it as it is", () => {
  const page = sealPage(
    `<!doctype html><body title='a "b" & c'>&amp; &quot; "quoted" </iframe><script>1 && 2</script></body>`,
  );
  const held = /srcdoc="([^"]*)"><\/iframe>$/.exec(sealedFrame(page))?.[1];
  assert.ok(held, "the page cannot end the attribute it is in");
  assert.equal(held.replace(/&quot;/g, '"').replace(/&amp;/g, "&"), page);
  assert.match(sealedFrame(page), /<iframe [^>]*sandbox="allow-scripts"/);
  assert.doesNotMatch(sealedFrame(page), /allow-same-origin/);
});

test("the document around a page passes on what the page says, and says where it wanted to go", () => {
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(sealedFrame("<p>x</p>"))?.[1];
  assert.ok(script);
  const said: unknown[] = [];
  const page = {};
  const heard: Array<(event: { source: unknown; data: unknown }) => void> = [];
  const blocked: Array<(event: { blockedURI: string; effectiveDirective: string }) => void> = [];
  new Function("document", "addEventListener", "frames", "parent", script)(
    {
      baseURI: "https://aperture.example/app",
      addEventListener: (_: string, listen: (typeof blocked)[number]) => blocked.push(listen),
    },
    (_: string, listen: (typeof heard)[number]) => heard.push(listen),
    [page],
    { postMessage: (data: unknown) => said.push(data) },
  );
  for (const listen of heard) {
    listen({ source: page, data: "the page" });
    listen({ source: {}, data: "somebody else" });
  }
  assert.deepEqual(said, ["the page"]);
  // The page has gone, or tried to: only the document around it hears that this was refused.
  for (const listen of blocked)
    listen({ blockedURI: "https://login.example", effectiveDirective: "frame-src" });
  assert.deepEqual(said.slice(1), [
    { type: "aperture-preview-outside", outside: ["https://login.example/"] },
  ]);
});

/** Runs the part our scripts share, as it would run in a page at this address. */
function inPage(links: Array<{ rel?: string; href: string }> = []) {
  const heard: Array<(event: { blockedURI: string; effectiveDirective: string }) => void> = [];
  const document = {
    baseURI: "https://aperture.example/app",
    addEventListener: (name: string, listen: (typeof heard)[number]) => {
      assert.equal(name, "securitypolicyviolation");
      heard.push(listen);
    },
    querySelectorAll: () =>
      links.map((link) => ({ getAttribute: (name: "rel" | "href") => link[name] ?? null })),
  };
  const page = new Function(
    "document",
    `${ASKED_OUTSIDE}\nreturn { outside, refused, askedByLinks, ownServer: () => ownServer };`,
  )(document) as {
    outside: string[];
    refused: (msg: string) => boolean;
    askedByLinks: () => void;
    ownServer: () => boolean;
  };
  return {
    ...page,
    block: (blockedURI: string, effectiveDirective: string) =>
      heard.forEach((listen) => listen({ blockedURI, effectiveDirective })),
  };
}

test("a page says which other sites it asked, each address once", () => {
  const page = inPage([
    { rel: "stylesheet", href: "https://fonts.example/css?family=A" },
    { rel: "Alternate StyleSheet", href: "//cdn.example/dark.css" },
    { rel: "preconnect", href: "https://static.example" },
    { rel: "canonical", href: "https://my-site.example/" },
    { rel: "stylesheet", href: "missing.css" },
    { href: "https://no-rel.example" },
  ]);
  page.block("https://img.example/a.png?d=1", "img-src");
  page.block("https://img.example/a.png?d=1", "img-src");
  // What a policy reports when it stopped no request.
  for (const word of ["inline", "eval", "data", "blob"]) page.block(word, "script-src-elem");
  // A file the page expects beside it: no preview has it, and it is no other site.
  page.block("https://aperture.example/logo.png", "img-src");
  page.askedByLinks();
  assert.deepEqual(page.outside, [
    "https://img.example/a.png?d=1",
    "https://fonts.example/css?family=A",
    "https://cdn.example/dark.css",
    "https://static.example/",
  ]);
  assert.equal(page.ownServer(), false);
});

test("an error that only says a request was refused is not the page's", () => {
  const untouched = inPage();
  assert.equal(untouched.refused("Failed to fetch"), false, "nothing was refused here");
  const page = inPage();
  page.block("https://aperture.example/api/tasks", "connect-src");
  assert.deepEqual(page.outside, []);
  assert.equal(page.ownServer(), true);
  for (const msg of [
    "Failed to fetch. Refused to connect because it violates the document's Content Security Policy.",
    "NetworkError when attempting to fetch resource.",
    "Load failed",
    "Network Error",
  ])
    assert.equal(page.refused(msg), true, msg);
  assert.equal(page.refused("Cannot read properties of undefined (reading 'map')"), false);
});

test("only real addresses are taken from what a page says it asked for", () => {
  assert.deepEqual(
    outsideAddresses([
      "https://a.example/x",
      "https://a.example/x",
      "http://b.example",
      "wss://c.example/live",
      "javascript:alert(1)",
      "data:text/html,hi",
      "not an address",
      42,
      null,
      `https://long.example/${"x".repeat(500)}`,
    ]),
    ["https://a.example/x", "http://b.example/", "wss://c.example/live"],
  );
  assert.deepEqual(outsideAddresses("https://a.example"), []);
  assert.equal(
    outsideAddresses(Array.from({ length: 90 }, (_, i) => `https://s${i}.example/`)).length,
    20,
  );
  assert.deepEqual(
    outsideSites(["https://a.example/1", "https://a.example/2", "https://b.example:8443/"]),
    ["a.example", "b.example:8443"],
  );
});
