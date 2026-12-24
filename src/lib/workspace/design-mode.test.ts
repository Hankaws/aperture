import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assembleHtmlPreview,
  cssFromPreview,
  formatDesignCaptures,
  guessSource,
  hotReloadStyles,
  htmlFiles,
  isDesignPayload,
  pickHtmlEntry,
  PICKER_SCRIPT,
  previewMarkupKey,
  RENDER_PROBE_SCRIPT,
  renderProbeDocument,
  SNAPSHOT_SCRIPT,
  snapshotDocument,
  sanitizePreviewHtml,
  type DesignCapture,
} from "./design-mode.ts";

const files = {
  "preview.html": `<html><head><link rel="stylesheet" href="preview.css"></head><body><button class="cta">Go</button></body></html>`,
  "preview.css": `.cta { color: red; }`,
  "src/index.ts": "export {}",
};

test("htmlFiles lists html only", () => {
  assert.deepEqual(htmlFiles(files), ["preview.html"]);
});

test("pickHtmlEntry prefers preview.html", () => {
  assert.equal(pickHtmlEntry(files, "src/index.ts"), "preview.html");
});

test("assembleHtmlPreview inlines css and injects picker", () => {
  const html = assembleHtmlPreview(files, "preview.html");
  assert.match(html, /data-from="preview.css"/);
  assert.match(html, /\.cta \{ color: red; \}/);
  assert.match(html, /aperture-design-pick/);
  assert.doesNotMatch(html, /<link rel="stylesheet" href="preview.css">/);
});

test("sanitizePreviewHtml strips scripts and handlers", () => {
  const dirty = `<p onclick="steal()">x</p><script>alert(1)</script><a href="javascript:alert(2)">y</a>`;
  const clean = sanitizePreviewHtml(dirty);
  assert.doesNotMatch(clean, /<script/i);
  assert.doesNotMatch(clean, /onclick/i);
  assert.doesNotMatch(clean, /javascript:/i);
  assert.match(clean, /<p>x<\/p>/);
});

test("assembleHtmlPreview does not keep page scripts", () => {
  const html = assembleHtmlPreview(
    {
      "evil.html": `<body><button>Go</button><script>parent.postMessage({type:'aperture-design-pick'},'*')</script></body>`,
    },
    "evil.html",
  );
  // Only ours remain: the error reporter and the picker.
  assert.equal((html.match(/<script/gi) ?? []).length, 2);
  assert.match(html, /aperture-design-pick/);
  assert.doesNotMatch(html, /parent\.postMessage\(\{type:'aperture-design-pick'\}/);
});

test("isDesignPayload rejects junk", () => {
  assert.equal(isDesignPayload(null), false);
  assert.equal(isDesignPayload({ selector: "a" }), false);
  const picked = {
    selector: "button.cta",
    tag: "button",
    text: "Go",
    html: "<button>",
    neighborhood: "",
    css: "color: red",
    bounds: { x: 0, y: 0, w: 8, h: 8 },
    screenshot: null,
  };
  assert.equal(isDesignPayload(picked), true);
  // The editor shows the picture itself: only one that is in the message, never an address.
  assert.equal(isDesignPayload({ ...picked, screenshot: "data:image/png;base64,AAAA" }), true);
  assert.equal(isDesignPayload({ ...picked, screenshot: "https://a.example/x.png" }), false);
});

test("guessSource finds class in css", () => {
  assert.equal(guessSource(files, "button.cta"), "preview.html:1");
});

test("css-only edit keeps markup key", () => {
  const a = assembleHtmlPreview(files, "preview.html");
  const b = assembleHtmlPreview(
    { ...files, "preview.css": ".cta { color: blue; }" },
    "preview.html",
  );
  assert.equal(previewMarkupKey(a), previewMarkupKey(b));
  assert.match(cssFromPreview(b)["preview.css"] ?? "", /blue/);
});

test("html edit changes markup key", () => {
  const a = assembleHtmlPreview(files, "preview.html");
  const b = assembleHtmlPreview(
    { ...files, "preview.html": files["preview.html"]!.replace("Go", "Next") },
    "preview.html",
  );
  assert.notEqual(previewMarkupKey(a), previewMarkupKey(b));
});

test("hotReloadStyles patches matching tags", () => {
  const el = {
    path: "preview.css",
    textContent: ".cta { color: red; }",
    getAttribute() {
      return this.path;
    },
  };
  const changed = hotReloadStyles(
    { querySelectorAll: () => [el] },
    assembleHtmlPreview({ ...files, "preview.css": ".cta { color: blue; }" }, "preview.html"),
  );
  assert.equal(changed, true);
  assert.match(el.textContent, /blue/);
});

test("formatDesignCaptures includes intent and neighborhood", () => {
  const cap: DesignCapture = {
    id: "1",
    path: "preview.html",
    selector: "button.cta",
    tag: "button",
    text: "Go",
    html: `<button class="cta">Go</button>`,
    neighborhood: `<header><button class="cta">Go</button></header>`,
    css: "display: inline-block",
    bounds: { x: 8, y: 8, w: 80, h: 32 },
    screenshot: null,
    source: "preview.css:1",
    note: "Make the CTA quieter",
  };
  const text = formatDesignCaptures([cap]);
  assert.match(text, /Design Mode capture from preview.html/);
  assert.match(text, /selector: button\.cta/);
  assert.match(text, /intent: Make the CTA quieter/);
  assert.match(text, /source: preview.css:1/);
  assert.match(text, /neighborhood:/);
  assert.match(text, /<button class="cta">Go<\/button>/);
});

test("formatDesignCaptures names the matched rules and the page's design tokens", () => {
  const cap: DesignCapture = {
    id: "1",
    path: "preview.html",
    selector: "button.cta",
    tag: "button",
    text: "Go",
    html: `<button class="cta">Go</button>`,
    neighborhood: "",
    css: "display: inline-block",
    bounds: { x: 8, y: 8, w: 80, h: 32 },
    screenshot: null,
    source: null,
    note: "",
    rules: [{ from: "preview.css", selector: ".cta" }],
  };
  const withTokens = {
    ...files,
    "preview.css": `:root { --accent: #3b9eff; }\n.cta { color: var(--accent); }`,
  };
  const text = formatDesignCaptures([cap], withTokens);
  assert.match(text, /styled by: \.cta \(preview\.css\)/);
  assert.match(text, /Design tokens[^\n]*\n--accent: #3b9eff/);
  assert.doesNotMatch(formatDesignCaptures([cap]), /Design tokens/);
});

test("the picker script keeps its regex escapes once injected", () => {
  // A template literal eats a lone backslash: /\s+/ would reach the page as /s+/.
  assert.ok(PICKER_SCRIPT.includes("split(/\\s+/)"));
  assert.ok(PICKER_SCRIPT.includes("/\\.css$/i"));
});

test("scripts are stripped by default, exactly as before", () => {
  const files = {
    "index.html": '<html><body><h1>hi</h1><script src="./app.js"></script></body></html>',
    "app.js": "console.log('ran');",
  };
  const out = assembleHtmlPreview(files, "index.html");
  assert.doesNotMatch(out, /console\.log\('ran'\)/);
  assert.doesNotMatch(out, /app\.js/);
});

test("with scripts on, a workspace script is inlined", () => {
  const files = {
    "index.html": '<html><body><script src="./app.js"></script></body></html>',
    "app.js": "window.ran = true;",
  };
  const out = assembleHtmlPreview(files, "index.html", { runScripts: true });
  assert.match(out, /window\.ran = true;/);
  assert.match(out, /data-from="app\.js"/);
  // The src is consumed by the inline body, not left to fetch.
  assert.doesNotMatch(out, /src="\.\/app\.js"/);
});

test("with scripts on, an inline script survives", () => {
  const files = { "index.html": "<html><body><script>window.x = 1;</script></body></html>" };
  const out = assembleHtmlPreview(files, "index.html", { runScripts: true });
  assert.match(out, /window\.x = 1;/);
});

test("a remote script is dropped even with scripts on", () => {
  const files = {
    "index.html": '<html><body><script src="https://cdn.example.com/x.js"></script></body></html>',
  };
  const out = assembleHtmlPreview(files, "index.html", { runScripts: true });
  assert.doesNotMatch(out, /cdn\.example\.com/);
});

test("a module with relative imports is not inlined", () => {
  // Inlined, its `./util.js` would resolve against about:srcdoc and fail —
  // a module-resolution error that says nothing about the user's code.
  const files = {
    "index.html": '<html><body><script type="module" src="./main.js"></script></body></html>',
    "main.js": 'import { u } from "./util.js";\nu();',
    "util.js": "export function u() {}",
  };
  const out = assembleHtmlPreview(files, "index.html", { runScripts: true });
  assert.doesNotMatch(out, /import \{ u \}/);
});

test("a module without relative imports is inlined", () => {
  const files = {
    "index.html": '<html><body><script type="module" src="./main.js"></script></body></html>',
    "main.js": "document.title = 'ok';",
  };
  const out = assembleHtmlPreview(files, "index.html", { runScripts: true });
  assert.match(out, /document\.title = 'ok';/);
});

test("embedding and navigation stay blocked whether scripts run or not", () => {
  const files = {
    "index.html":
      '<html><body><iframe src="x"></iframe><base href="/evil/"><object data="x"></object>' +
      '<meta http-equiv="refresh" content="0"><form action="x"></form></body></html>',
  };
  for (const runScripts of [false, true]) {
    const out = assembleHtmlPreview(files, "index.html", { runScripts });
    assert.doesNotMatch(out, /<iframe/i, `iframe leaked (runScripts=${runScripts})`);
    assert.doesNotMatch(out, /<base/i, `base leaked (runScripts=${runScripts})`);
    assert.doesNotMatch(out, /<object/i, `object leaked (runScripts=${runScripts})`);
    assert.doesNotMatch(
      out,
      /http-equiv\s*=\s*["']?refresh/i,
      `meta refresh leaked (runScripts=${runScripts})`,
    );
    assert.doesNotMatch(out, /<form/i, `form leaked (runScripts=${runScripts})`);
  }
});

test("with scripts off, a policy first in the document admits only the preview's own scripts", () => {
  const page =
    "<!doctype html><html><head></head><body><svg/onload=go()></svg><script>go()</script></body></html>";
  for (const [name, out] of [
    ["preview", assembleHtmlPreview({ "index.html": page }, "index.html")],
    ["waiting page", assembleHtmlPreview({ "index.html": page }, "index.html", { sealed: true })],
    ["render check", renderProbeDocument({ "index.html": page }, "index.html")],
    ["visual proof", snapshotDocument({ "index.html": page }, "index.html")],
  ] as const) {
    const policy =
      /^<!doctype html><meta http-equiv="Content-Security-Policy" content="(?:default-src 'none'; )?script-src 'nonce-([0-9a-f]{32})'; /.exec(
        out,
      );
    assert.ok(policy, `${name}: the policy is not first: ${out.slice(0, 120)}`);
    const scripts = out.match(/<script\b[^>]*>/g) ?? [];
    assert.ok(scripts.length >= 2, name);
    assert.ok(
      scripts.every((tag) => tag === `<script nonce="${policy![1]}">`),
      `${name}: ${scripts.join(" ")}`,
    );
  }
  // Markup before any <head> still comes after the policy, so the policy covers it.
  for (const html of [
    "<img src=x onerror=go()><p>hi</p>",
    "<img src=x onerror=go()><html><head></head><body><p>hi</p></body></html>",
  ]) {
    const early = assembleHtmlPreview({ "index.html": html }, "index.html");
    assert.ok(
      early.indexOf("Content-Security-Policy") < early.indexOf("<img"),
      early.slice(0, 160),
    );
    assert.match(early, /^(<!doctype html>)?<meta http-equiv="Content-Security-Policy"/);
  }
  // With scripts on, the page runs as written: no policy.
  assert.doesNotMatch(
    assembleHtmlPreview({ "index.html": page }, "index.html", { runScripts: true }),
    /Content-Security-Policy/,
  );
});

test("a waiting page loads nothing from other sites, with its scripts on or off", () => {
  // What a policy refuses is in sealed-page.test.ts. Here: every document of a change that waits has it.
  const project = {
    "index.html":
      '<!doctype html><html><head><link rel="stylesheet" href="style.css"><link rel="prerender" href="https://a.example/">' +
      '<script src="app.js"></script></head><body><img src="https://a.example/x.png"></body></html>',
    "style.css": "h1 { color: red }",
    "app.js": "document.title = 'on';",
  };
  for (const runScripts of [false, true]) {
    for (const [name, out] of [
      ["preview", assembleHtmlPreview(project, "index.html", { runScripts, sealed: true })],
      ["render check", renderProbeDocument(project, "index.html", { runScripts })],
      ["visual proof", snapshotDocument(project, "index.html", { runScripts })],
    ] as const) {
      const said = `${name}, scripts ${runScripts ? "on" : "off"}`;
      assert.match(
        out,
        /^<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; /,
        said,
      );
      assert.doesNotMatch(out, /<link/, said);
      assert.match(out, /<style data-from="style\.css">/, `${said}: the project's own styles stay`);
      assert.equal(out.includes("document.title = 'on';"), runScripts, `${said}: and its scripts`);
      assert.match(out, /aperture-preview-outside/, `${said}: it says what it asked for`);
    }
    // The page the project has is drawn as before.
    const kept = assembleHtmlPreview(project, "index.html", { runScripts });
    assert.match(kept, /<link rel="prerender"/);
    assert.doesNotMatch(kept, /default-src/);
  }
});

test("the scripts that go into a page are valid script", () => {
  assert.doesNotThrow(() => new Function(RENDER_PROBE_SCRIPT));
  for (const sealed of [false, true]) {
    const page = assembleHtmlPreview({ "index.html": "<p>hi</p>" }, "index.html", { sealed });
    const ours = [...page.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)];
    assert.equal(ours.length, 2, "the error reporter and the picker");
    for (const [, body] of ours)
      assert.doesNotThrow(() => new Function(body!), `sealed: ${sealed}`);
  }
});

test("inline handlers and javascript: URLs follow the switch", () => {
  const files = {
    "index.html": '<html><body><a href="javascript:void(0)" onclick="go()">x</a></body></html>',
  };
  const off = assembleHtmlPreview(files, "index.html");
  assert.doesNotMatch(off, /onclick/i);
  assert.doesNotMatch(off, /javascript:/i);
  // With scripts on they are the same capability as a <script> block, so
  // stripping them would only be theatre.
  const on = assembleHtmlPreview(files, "index.html", { runScripts: true });
  assert.match(on, /onclick/i);
});

test("the live preview's error reporter runs before the page's own scripts", () => {
  // An error thrown while the page loads was missed when the listener sat in the
  // picker at the end of <body>.
  const page =
    "<!doctype html><html><head><title>t</title></head><body><script>boom()</script></body></html>";
  const html = assembleHtmlPreview({ "index.html": page }, "index.html", { runScripts: true });
  const reporter = html.indexOf("aperture-preview-error");
  assert.ok(reporter > 0);
  assert.ok(reporter < html.indexOf("boom()"), "reporter must come first");
  assert.ok(html.indexOf("<title>") > reporter, "first thing in <head>");
  assert.equal(html.split("aperture-preview-error").length - 1, 1, "exactly one reporter");
});

test("visual proof's picture script is valid script, keeps design tokens and stays inside the page", () => {
  assert.doesNotThrow(() => new Function(SNAPSHOT_SCRIPT));
  // :root no longer matches inside the SVG: its rules move to html, and the computed tokens go with the copy.
  assert.match(SNAPSHOT_SCRIPT, /replace\(\/:root\\b\/g, "html"\)/);
  assert.match(SNAPSHOT_SCRIPT, /indexOf\("--"\) === 0/);
  // Nothing the page runs is drawn, and the picture only goes to the editor that framed it.
  assert.match(
    SNAPSHOT_SCRIPT,
    /querySelectorAll\("script,iframe,video,audio,object,embed,noscript"\)/,
  );
  assert.match(SNAPSHOT_SCRIPT, /parent\.postMessage/);
  assert.doesNotMatch(SNAPSHOT_SCRIPT, /fetch\(|XMLHttpRequest|sendBeacon/);
  const doc = snapshotDocument(
    { "index.html": "<html><body><p>hi</p></body></html>" },
    "index.html",
  );
  assert.ok(doc.indexOf("aperture-snapshot") < doc.indexOf("<p>hi</p>"));
});
