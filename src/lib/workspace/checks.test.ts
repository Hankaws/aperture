import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_FIX_WINDOW_MS,
  applyHeldBecause,
  canApply,
  mayApply,
  changeChecks,
  checksReady,
  checkStripState,
  importersOfRemoved,
  inTurnCheckPrompt,
  isUnusedIssue,
  isUntypedIssue,
  lookPrompt,
  newIssues,
  renderEntry,
  shouldAutoFix,
  shouldLookAgain,
  verifyForPending,
  waitForParts,
  type BrowserTests,
  type CheckRow,
} from "./checks.ts";
import { RENDER_PROBE_SCRIPT, renderProbeDocument } from "./design-mode.ts";
import type { ProposedEdit, VerifyReport } from "./types.ts";

function edit(path: string, newText: string, oldText = ""): ProposedEdit {
  return { id: `e_${path}`, path, oldText, newText, description: "", status: "pending" };
}

const FILES = {
  "src/a.ts": 'import { b } from "./b";\nexport const a = b + 1;\n',
  "src/b.ts": "export const b = 1;\n",
  "index.html": "<!doctype html><html><head></head><body><h1>Hi</h1></body></html>",
  "style.css": "h1 { color: red; }",
};

function row(rows: CheckRow[], id: CheckRow["id"]): CheckRow {
  return rows.find((r) => r.id === id)!;
}

test("inTurnCheckPrompt is empty when the staged file parses, and names a red check when it does not", () => {
  assert.equal(inTurnCheckPrompt(FILES, [edit("src/a.ts", FILES["src/a.ts"])]), null);
  const prompt = inTurnCheckPrompt(FILES, [edit("src/a.ts", "export const a = ;\n")]);
  assert.ok(prompt);
  assert.match(prompt ?? "", /Parses/);
  assert.match(prompt ?? "", /propose_edit/);
});

test("a failed parse counts while tests are still running", () => {
  assert.equal(checkStripState([{ status: "fail" }, { status: "running" }]), "failed");
  assert.equal(checkStripState([{ status: "running" }]), "running");
  assert.equal(checkStripState([{ status: "pass" }]), "clear");
  assert.equal(canApply("clear"), true);
  assert.equal(canApply("failed"), false);
  assert.equal(canApply("running"), false);
  assert.equal(canApply(null), false);
});

test("six rows, always in the same order", () => {
  const rows = changeChecks({
    files: FILES,
    edits: [edit("src/a.ts", FILES["src/a.ts"])],
    render: null,
  });
  assert.deepEqual(
    rows.map((r) => r.id),
    ["parse", "imports", "types", "preview", "tests", "safety"],
  );
});

test("new motion without a reduced-motion path is amber and does not hold Apply", () => {
  const rows = changeChecks({
    files: FILES,
    edits: [edit("style.css", "h1 { transition: color 200ms; }", FILES["style.css"])],
    render: null,
  });
  assert.equal(row(rows, "motion").status, "warn");
  assert.equal(checkStripState(rows), "clear");
  assert.equal(canApply(checkStripState(rows)), true);
});

test("a clean script change parses and resolves its imports", () => {
  const rows = changeChecks({
    files: FILES,
    edits: [edit("src/a.ts", 'import { b } from "./b";\nexport const a = b + 2;\n')],
    render: null,
  });
  assert.equal(row(rows, "parse").status, "pass");
  assert.equal(row(rows, "imports").status, "pass");
  assert.equal(row(rows, "preview").status, "skip");
});

test("a syntax error fails Parses, names the file, and holds the import check", () => {
  const rows = changeChecks({
    files: FILES,
    edits: [edit("src/a.ts", "export const a = (1;\n")],
    render: null,
  });
  const parse = row(rows, "parse");
  assert.equal(parse.status, "fail");
  assert.equal(parse.path, "src/a.ts");
  assert.match(parse.detail, /^src\/a\.ts: /);
  assert.equal(row(rows, "imports").status, "skip");
});

test("a type error fails Types", () => {
  const rows = changeChecks({
    files: FILES,
    edits: [edit("src/a.ts", "const title: string = 1;\n")],
    render: null,
  });
  assert.equal(row(rows, "parse").status, "pass");
  const types = row(rows, "types");
  assert.equal(types.status, "fail");
  assert.equal(types.path, "src/a.ts");
  assert.match(types.detail, /line 1/);
});

test("an issue the file already had is amber, does not block Apply, and is not sent back", () => {
  // The checker cannot see this name's declaration, which is the case for real
  // projects too: an edit elsewhere in the file must not be blocked by it.
  const before = "export const a = ghost + 1;\n";
  const files = { ...FILES, "src/a.ts": before };
  const rows = changeChecks({
    files,
    edits: [edit("src/a.ts", "// A comment above.\nexport const a = ghost + 2;\n", before)],
    render: null,
  });
  const types = row(rows, "types");
  assert.equal(types.status, "warn");
  assert.match(
    types.detail,
    /^Already there before this change: src\/a\.ts: .*cannot find name ghost/,
  );
  assert.equal(
    checkStripState(rows.filter((r) => r.id !== "tests" && r.id !== "preview")),
    "clear",
  );
  assert.equal(
    inTurnCheckPrompt(files, [
      edit("src/a.ts", "// A comment above.\nexport const a = ghost + 2;\n", before),
    ]),
    null,
  );
});

test("a second use of a name the file already lacked is still new", () => {
  const before = "export const a = ghost + 1;\n";
  const rows = changeChecks({
    files: { ...FILES, "src/a.ts": before },
    edits: [edit("src/a.ts", "export const a = ghost + 1;\nexport const c = ghost;\n", before)],
    render: null,
  });
  assert.equal(row(rows, "types").status, "fail");
});

test("an unresolved import the file already had is amber; a new one is red", () => {
  const before = 'import { x } from "./gone";\nexport const a = x;\n';
  const files = { ...FILES, "src/a.ts": before };
  const kept = changeChecks({
    files,
    edits: [edit("src/a.ts", 'import { x } from "./gone";\nexport const a = x + 1;\n', before)],
    render: null,
  });
  assert.equal(row(kept, "imports").status, "warn");
  const added = changeChecks({
    files,
    edits: [
      edit(
        "src/a.ts",
        'import { x } from "./gone";\nimport { y } from "./also-gone";\nexport const a = x + y;\n',
        before,
      ),
    ],
    render: null,
  });
  assert.equal(row(added, "imports").status, "fail");
  assert.match(row(added, "imports").detail, /also-gone/);
});

test("newIssues compares without line numbers, and counts repeats", () => {
  const before = ["type error at line 3: cannot find name ghost"];
  assert.deepEqual(newIssues(["type error at line 9: cannot find name ghost"], before), []);
  assert.deepEqual(
    newIssues(
      [
        "type error at line 9: cannot find name ghost",
        "type error at line 12: cannot find name ghost",
      ],
      before,
    ),
    ["type error at line 12: cannot find name ghost"],
  );
  assert.deepEqual(
    newIssues(
      ['imports "./x" at line 4, which does not exist in the project'],
      ['imports "./x" at line 1, which does not exist in the project'],
    ),
    [],
  );
});

test("an import of a file that does not exist fails Imports resolve", () => {
  const rows = changeChecks({
    files: FILES,
    edits: [edit("src/a.ts", 'import { c } from "./c";\nexport const a = c;\n')],
    render: null,
  });
  assert.equal(row(rows, "parse").status, "pass");
  const imports = row(rows, "imports");
  assert.equal(imports.status, "fail");
  assert.equal(imports.path, "src/a.ts");
  assert.match(imports.detail, /\.\/c/);
});

test("an import of a file staged in the same change resolves", () => {
  const rows = changeChecks({
    files: FILES,
    edits: [
      edit("src/a.ts", 'import { c } from "./c";\nexport const a = c;\n'),
      edit("src/c.ts", "export const c = 3;\n"),
    ],
    render: null,
  });
  assert.equal(row(rows, "imports").status, "pass");
});

test("a change with nothing checkable skips rather than passes", () => {
  const rows = changeChecks({ files: FILES, edits: [edit("README.md", "# hi")], render: null });
  // Safety reads every file for keys, a README too, so its pass is earned.
  for (const r of rows) assert.equal(r.status, r.id === "safety" ? "pass" : "skip", r.id);
});

test("a key in the change turns Safety red, holds Apply, and is never repeated", () => {
  const key = ["gh", "p_", "Zq9Xw8Vu7Ts6Rq5Po4Nm3Lk2Ji1Hg0Fe9Dc8B"].join("");
  const rows = changeChecks({
    files: FILES,
    edits: [edit("src/a.ts", `export const token = "${key}";\n`)],
    render: null,
  });
  const safety = row(rows, "safety");
  assert.equal(safety.status, "fail");
  assert.equal(safety.detail, "src/a.ts: adds a GitHub token at line 1");
  assert.equal(checkStripState(rows), "failed");
  assert.ok(!JSON.stringify(rows).includes(key));
  assert.match(safety.evidence ?? "", /read them from the environment/);
});

test("a new package is amber on Safety and holds nothing", () => {
  const files = { ...FILES, "package.json": JSON.stringify({ dependencies: {} }) };
  const rows = changeChecks({
    files,
    edits: [edit("package.json", JSON.stringify({ dependencies: { "left-pad": "^1.3.0" } }))],
    render: null,
  });
  const safety = row(rows, "safety");
  assert.equal(safety.status, "warn");
  assert.match(safety.detail, /^Worth a look: package\.json adds a dependency: left-pad/);
  assert.notEqual(checkStripState(rows), "failed");
});

test("the preview row reads the staged render, never assumes it", () => {
  const edits = [edit("style.css", "h1 { color: blue; }")];
  const at = (render: Parameters<typeof changeChecks>[0]["render"]) =>
    row(changeChecks({ files: FILES, edits, render }), "preview");
  assert.equal(at({ state: "pending" }).status, "running");
  assert.equal(at({ state: "done", errors: [], blank: false }).status, "pass");
  assert.equal(at({ state: "done", errors: [], blank: true }).status, "fail");
  assert.equal(at({ state: "timeout" }).status, "fail");
  const failed = at({
    state: "done",
    errors: ["ReferenceError: x is not defined", "second"],
    blank: false,
  });
  assert.equal(failed.status, "fail");
  assert.equal(failed.detail, "ReferenceError: x is not defined (+1 more)");
});

test("the preview row names what a waiting page did not get, and does not blame the page for it", () => {
  const edits = [edit("style.css", "h1 { color: blue; }")];
  const at = (render: Partial<Extract<Parameters<typeof changeChecks>[0]["render"], object>>) =>
    row(
      changeChecks({
        files: FILES,
        edits,
        render: { state: "done", errors: [], blank: false, ...render } as never,
      }),
      "preview",
    );
  const outside = ["fonts.example", "cdn.example"];
  const drawn = at({ outside });
  assert.equal(drawn.status, "pass");
  assert.equal(
    drawn.detail,
    "The staged page renders with no errors. Until you apply the change, it loads nothing from fonts.example and cdn.example.",
  );
  // An empty page that waits for something says nothing about the change; one that has it all does.
  const empty = at({ blank: true, outside: ["cdn.example"] });
  assert.equal(empty.status, "skip");
  assert.equal(
    empty.detail,
    "Not judged: the page stays empty. Until you apply the change, it loads nothing from cdn.example.",
  );
  const served = at({ blank: true, ownServer: true });
  assert.deepEqual(
    [served.status, served.detail],
    ["skip", "Not judged: the page stays empty. Its own server does not run here."],
  );
  assert.equal(at({ blank: true, outside: [], ownServer: false }).status, "fail");
  // An error is still one. Whoever fixes it reads what was missing.
  const broken = at({ errors: ["TypeError: rows is undefined"], outside: ["api.example"] });
  assert.equal(broken.status, "fail");
  assert.equal(broken.detail, "TypeError: rows is undefined");
  assert.equal(
    broken.evidence,
    "TypeError: rows is undefined\nUntil you apply the change, it loads nothing from api.example.",
  );
});

test("the tests row reports the agent's run as it happened", () => {
  const at = (verify: VerifyReport | null) =>
    row(
      changeChecks({
        files: FILES,
        edits: [edit("src/b.ts", "export const b = 2;\n")],
        render: null,
        verify,
      }),
      "tests",
    );
  assert.equal(at(null).status, "skip");
  assert.match(at(null).detail, /Not run/);
  const passed = at({ script: "test", status: "passed", detail: "npm run test passed." });
  assert.deepEqual([passed.status, passed.label], ["pass", "Tests pass"]);
  const lint = at({ script: "lint", status: "passed", detail: "" });
  assert.equal(lint.label, "lint passes");
  const failed = at({
    script: "test",
    status: "failed",
    detail: "AssertionError: nope",
    rechecked: true,
  });
  assert.equal(failed.status, "fail");
  assert.equal(failed.detail, "npm run test failed after the agent's fix: AssertionError: nope");
  const notRun = at({
    script: "test",
    status: "not_run",
    detail: "No sandbox is configured, so this project cannot be run here.",
  });
  assert.equal(notRun.status, "skip");
  assert.equal(notRun.label, "Tests");
  assert.match(notRun.detail, /^Not run: No sandbox/);
});

test("a green run cannot vouch for a change that skips the tests it is judged by", () => {
  const files = {
    ...FILES,
    "tests/b.test.ts": 'import { test } from "node:test";\ntest("b is 1", () => {});\n',
  };
  const skipping = edit(
    "tests/b.test.ts",
    'import { test } from "node:test";\ntest.skip("b is 1", () => {});\n',
  );
  const passed: VerifyReport = { script: "test", status: "passed", detail: "npm run test passed." };
  const tests = row(
    changeChecks({
      files,
      edits: [edit("src/b.ts", "export const b = 2;\n"), skipping],
      render: null,
      verify: passed,
    }),
    "tests",
  );
  assert.equal(tests.status, "fail");
  assert.equal(tests.detail, "Not counted as a pass: this change skips 1 test in tests/b.test.ts.");
  assert.match(
    tests.evidence ?? "",
    /\(npm run test passed\.\)\nMake the code pass the tests as they were\./,
  );
  assert.match(lookPrompt([tests]), /skips 1 test in tests\/b\.test\.ts/);
  // The same run with the code fixed and the tests left alone is green.
  const honest = row(
    changeChecks({
      files,
      edits: [edit("src/b.ts", "export const b = 2;\n")],
      render: null,
      verify: passed,
    }),
    "tests",
  );
  assert.equal(honest.status, "pass");
});

test("a skip under a condition with its reason is amber beside a green run, and holds nothing", () => {
  const files = {
    ...FILES,
    "tests/b.test.ts": 'import { test } from "node:test";\ntest("b is 1", () => {});\n',
  };
  const reasoned = edit(
    "tests/b.test.ts",
    'import { test } from "node:test";\ntest("b is 1", (t) => { test.skip(process.platform === "win32", "No symlinks on Windows"); });\n',
  );
  const passed: VerifyReport = { script: "test", status: "passed", detail: "npm run test passed." };
  const tests = row(
    changeChecks({ files, edits: [reasoned], render: null, verify: passed }),
    "tests",
  );
  assert.equal(tests.status, "warn");
  assert.equal(
    tests.detail,
    "Worth a look: this change skips a test in tests/b.test.ts under a condition, and says why. npm run test passed.",
  );
  // A failing run stays red: the note does not soften it.
  const failed: VerifyReport = { script: "test", status: "failed", detail: "AssertionError" };
  assert.equal(
    row(changeChecks({ files, edits: [reasoned], render: null, verify: failed }), "tests").status,
    "fail",
  );
});

test("the agent's own run: what was failing before the change is amber, as in the browser", () => {
  const verify: VerifyReport = { script: "test", status: "failed", detail: "AssertionError" };
  const tests = (report: VerifyReport) =>
    row(
      changeChecks({ files: FILES, edits: [edit("src/a.ts", "")], render: null, verify: report }),
      "tests",
    );
  assert.equal(tests(verify).status, "fail");
  const old = tests({ ...verify, preexisting: true });
  assert.equal(old.status, "warn");
  assert.equal(old.detail, "Already failing before this change: AssertionError");
});

test("renderEntry: only a change that can alter the page is rendered", () => {
  assert.equal(renderEntry(FILES, [edit("src/a.ts", "")]), null);
  assert.equal(renderEntry(FILES, [edit("style.css", "")]), "index.html");
  assert.equal(
    renderEntry(FILES, [edit("app.js", "")]),
    null,
    "scripts off: a script cannot change the page",
  );
  assert.equal(renderEntry(FILES, [edit("app.js", "")], { runScripts: true }), "index.html");
  assert.equal(
    renderEntry({ "style.css": "" }, [edit("style.css", "")]),
    null,
    "no page to render",
  );
  const pages = { ...FILES, "about.html": "<p>about</p>" };
  assert.equal(
    renderEntry(pages, [edit("about.html", "<p>new</p>")]),
    "about.html",
    "the edited page wins",
  );
});

test("verifyForPending takes the latest message that still has pending edits", () => {
  const passed: VerifyReport = { script: "test", status: "passed", detail: "" };
  const failed: VerifyReport = { script: "test", status: "failed", detail: "x" };
  const applied = { ...edit("a.ts", ""), status: "applied" as const };
  assert.equal(
    verifyForPending([
      { edits: [edit("a.ts", "")], verify: failed },
      { edits: [applied], verify: passed },
    ]),
    failed,
  );
  assert.equal(verifyForPending([{ edits: [edit("a.ts", "")] }]), null);
  assert.equal(verifyForPending([]), null);
});

test("the probe goes first in the page, so it sees the page's own errors", () => {
  const doc = renderProbeDocument(FILES, "index.html");
  const probeAt = doc.indexOf("aperture-render-probe");
  assert.ok(probeAt > doc.indexOf("<head>") && probeAt < doc.indexOf("<h1>"));
  const header = renderProbeDocument({ "p.html": "<header>x</header>" }, "p.html");
  assert.ok(
    header.indexOf("aperture-render-probe") < header.indexOf("<header>"),
    "<header> is not <head>",
  );
  assert.doesNotMatch(RENDER_PROBE_SCRIPT, /<\/script>/i);
});

test("the browser run fills the tests row when the sandbox did not run", () => {
  const at = (browser: BrowserTests, verify: VerifyReport | null = null) =>
    row(
      changeChecks({
        files: FILES,
        edits: [edit("src/b.ts", "export const b = 2;\n")],
        render: null,
        verify,
        browser,
      }),
      "tests",
    );
  assert.equal(at({ state: "running", script: "test" }).status, "running");
  const passed = at({ state: "done", script: "test", passed: true, detail: "", pass: 3 });
  assert.deepEqual(
    [passed.status, passed.detail],
    ["pass", "npm run test passed in the browser (3 tests)."],
  );
  const failed = at({
    state: "done",
    script: "test",
    passed: false,
    detail: "Error: first item should be tsk_100",
  });
  assert.deepEqual(
    [failed.status, failed.detail],
    ["fail", "npm run test fails in the browser: Error: first item should be tsk_100"],
  );
  const before = at({
    state: "done",
    script: "test",
    passed: false,
    detail: "Error: x",
    preexisting: true,
  });
  assert.deepEqual(
    [before.status, before.label, before.detail],
    ["warn", "Tests", "Already failing before this change: Error: x"],
  );
  const unsupported = at({
    state: "unsupported",
    reason: "`npm run test` runs vitest, which needs a real Node.",
  });
  assert.equal(unsupported.status, "skip");
  assert.match(unsupported.detail, /^Not run: .*vitest/);
  // A real sandbox run is the stronger evidence and wins.
  const sandbox = at(
    { state: "done", script: "test", passed: false, detail: "x" },
    { script: "test", status: "passed", detail: "" },
  );
  assert.equal(sandbox.status, "pass");
  assert.match(sandbox.detail, /^npm run test passed\.$/);
  // A sandbox that never ran defers to the browser.
  const deferred = at(
    { state: "done", script: "test", passed: true, detail: "" },
    { script: "test", status: "not_run", detail: "No sandbox." },
  );
  assert.equal(deferred.status, "pass");
});

test("shouldAutoFix: one fix, for a fresh Composer change that broke the tests", () => {
  const now = 1_000_000;
  const message = { role: "assistant", createdAt: now - 1000, modelSource: "hosted", plan: [] };
  const failing: BrowserTests = { state: "done", script: "test", passed: false, detail: "x" };
  assert.equal(shouldAutoFix(message, failing, now), true);
  assert.equal(shouldAutoFix({ ...message, autoFixed: true }, failing, now), false, "only once");
  assert.equal(
    shouldAutoFix({ ...message, modelSource: undefined }, failing, now),
    false,
    "not an external agent's change",
  );
  assert.equal(
    shouldAutoFix({ ...message, createdAt: now - AUTO_FIX_WINDOW_MS - 1 }, failing, now),
    false,
    "not an old change",
  );
  assert.equal(
    shouldAutoFix(message, { ...failing, preexisting: true }, now),
    false,
    "not a failure it did not cause",
  );
  assert.equal(shouldAutoFix(message, { ...failing, passed: true }, now), false);
  assert.equal(shouldAutoFix(message, { state: "running", script: "test" }, now), false);
  assert.equal(shouldAutoFix({ ...message, role: "user" }, failing, now), false);
  assert.equal(shouldAutoFix(null, failing, now), false);
});

test("shouldLookAgain: one look, after the preview has finished, and not on a replay", () => {
  const now = 1_000_000;
  const message = { role: "assistant", createdAt: now - 1000, modelSource: "hosted" };
  const red: CheckRow[] = [
    {
      id: "preview",
      label: "Preview renders",
      status: "fail",
      detail: "The staged page renders blank.",
    },
  ];
  const clear: CheckRow[] = [
    {
      id: "preview",
      label: "Preview renders",
      status: "pass",
      detail: "The staged page renders with no errors.",
    },
  ];
  assert.equal(checksReady({ state: "pending" }, null), false);
  assert.equal(
    checksReady({ state: "done", errors: [], blank: true }, { state: "running", script: "test" }),
    false,
  );
  assert.equal(checksReady({ state: "done", errors: [], blank: true }, null), true);
  const opts = { ready: true, replay: false, typed: false };
  assert.equal(shouldLookAgain(message, red, now, opts), true);
  assert.equal(
    shouldLookAgain(message, red, now, { ...opts, ready: false }),
    false,
    "still rendering",
  );
  assert.equal(
    shouldLookAgain(message, red, now, { ...opts, replay: true }),
    false,
    "a replay cannot fix it",
  );
  assert.equal(
    shouldLookAgain(message, red, now, { ...opts, typed: true }),
    false,
    "the person is typing in it",
  );
  assert.equal(
    shouldLookAgain({ ...message, autoFixed: true }, red, now, opts),
    false,
    "only once",
  );
  assert.equal(shouldLookAgain(message, clear, now, opts), false);
  assert.match(lookPrompt(red), /The staged page renders blank/);
});

test("the Apply shortcut follows the Apply buttons: not while a check is red or still running", () => {
  assert.equal(applyHeldBecause("clear", false), null);
  assert.match(applyHeldBecause("failed", false) ?? "", /A check is red/);
  assert.match(applyHeldBecause("running", false) ?? "", /Waiting for the checks/);
  assert.match(applyHeldBecause(null, false) ?? "", /Waiting for the checks/);
  assert.match(applyHeldBecause("clear", true) ?? "", /Wait until this turn finishes/);
});

test("Types from real tsc: running, new errors red, old ones amber, clean is a pass, and the light check when it cannot run", () => {
  const files = { "src/a.ts": "export const a: number = 1;\n" };
  const edits = [
    edit(
      "src/a.ts",
      'export const a: number = 1;\nexport const b: number = "x";\n',
      files["src/a.ts"],
    ),
  ];
  const base = { files, edits, render: null };

  const running = row(changeChecks({ ...base, tsc: { state: "running" } }), "types");
  assert.equal(running.status, "running");
  assert.equal(checksReady(null, null, { state: "running" }), false);

  const fresh = "TS2322 at line 2: Type 'string' is not assignable to type 'number'.";
  const failed = row(
    changeChecks({
      ...base,
      tsc: {
        state: "done",
        after: { "src/a.ts": [fresh] },
        before: { "src/a.ts": [] },
        checked: 4,
        ms: 1200,
      },
    }),
    "types",
  );
  assert.equal(failed.status, "fail");
  assert.equal(failed.path, "src/a.ts");
  assert.match(failed.detail, /TS2322 at line 2/);

  // The same error at another line before the change: already there, not this change's.
  const old = "TS2322 at line 1: Type 'string' is not assignable to type 'number'.";
  const warned = row(
    changeChecks({
      ...base,
      tsc: {
        state: "done",
        after: { "src/a.ts": [fresh] },
        before: { "src/a.ts": [old] },
        checked: 4,
        ms: 1200,
      },
    }),
    "types",
  );
  assert.equal(warned.status, "warn");

  // A caller broken in another file is this change's too.
  const caller = row(
    changeChecks({
      ...base,
      tsc: {
        state: "done",
        after: {
          "src/a.ts": [],
          "src/use.ts": ["TS2554 at line 3: Expected 2 arguments, but got 1."],
        },
        before: { "src/use.ts": [] },
        checked: 4,
        ms: 1200,
      },
    }),
    "types",
  );
  assert.equal(caller.status, "fail");
  assert.equal(caller.path, "src/use.ts");

  const clean = row(
    changeChecks({
      ...base,
      edits: [edit("src/a.ts", "export const a: number = 2;\n", files["src/a.ts"])],
      tsc: {
        state: "done",
        after: { "src/a.ts": [] },
        before: { "src/a.ts": [] },
        checked: 4,
        ms: 1200,
      },
    }),
    "types",
  );
  assert.equal(clean.status, "pass");
  assert.match(
    clean.detail,
    /^tsc found no errors in 1 file this change touches \(4 in the project, 1\.2s\)\.$/,
  );

  const fallback = row(
    changeChecks({ ...base, tsc: { state: "unavailable", reason: "Project too large." } }),
    "types",
  );
  assert.equal(
    fallback.status,
    "fail",
    "the light check still catches a literal of the wrong type",
  );
  assert.match(fallback.detail, /tsc did not run: Project too large\./);
});

test("a check whose part did not load is a dash, and in the strip Apply waits for it", () => {
  const files = {
    "src/a.ts": "export const a: number = 1;\n",
    "tests/a.test.ts": 'import { test } from "node:test";\n',
  };
  const reason = "It did not load. Reload the page and try again.";
  const hook = {
    id: "h",
    name: "API rules",
    script: "check:api",
    on: ["stage" as const],
    files: [],
  };
  const rowsFor = (newText: string) =>
    changeChecks({
      files,
      edits: [edit("src/a.ts", newText, files["src/a.ts"])],
      render: null,
      browser: { state: "unsupported", reason, unloaded: true },
      tsc: { state: "unavailable", reason, unloaded: true },
      hooks: [{ hook, state: "unsupported", reason, unloaded: true }],
    });
  const shown = (rows: CheckRow[]) =>
    ["types", "tests", "hook:h"].map((id) => row(rows, id as CheckRow["id"]).status);

  const fine = rowsFor("export const a: number = 2;\n");
  assert.deepEqual(shown(fine), ["pass", "skip", "skip"]);
  assert.equal(checkStripState(fine), "clear");
  const waiting = waitForParts(fine);
  assert.deepEqual(shown(waiting), ["running", "running", "running"]);
  assert.equal(checkStripState(waiting), "running");
  assert.equal(canApply(checkStripState(waiting)), false);
  assert.match(row(waiting, "tests").detail, /^Not run yet: its part of Aperture did not load\.$/);
  // One that simply cannot run here is not waited for.
  const plain = changeChecks({
    files,
    edits: [edit("src/a.ts", "export const a: number = 2;\n", files["src/a.ts"])],
    render: null,
    browser: { state: "unsupported", reason: "vitest needs a real Node." },
  });
  assert.deepEqual(waitForParts(plain), plain);

  // What the light check finds by itself is red either way.
  const wrong = waitForParts(rowsFor('export const a: number = "two";\n'));
  assert.deepEqual(shown(wrong), ["fail", "running", "running"]);
  assert.equal(checkStripState(wrong), "failed");
});

test("Types: code a change declares and never uses is amber, not red, unless a real type error comes with it", () => {
  const files = { "src/a.ts": "export const a = 1;\n" };
  const edits = [
    edit("src/a.ts", "type Unused = { id: string };\nexport const a = 1;\n", files["src/a.ts"]),
  ];
  const base = { files, edits, render: null };
  const unused = "TS6196 at line 1: 'Unused' is declared but never used.";
  const unusedImport = "TS6133 at line 2: 'Rule' is declared but its value is never read.";
  const done = (after: string[]) => ({
    state: "done" as const,
    after: { "src/a.ts": after },
    before: { "src/a.ts": [] },
    checked: 3,
    ms: 900,
  });

  const amber = row(changeChecks({ ...base, tsc: done([unused, unusedImport]) }), "types");
  assert.equal(amber.status, "warn");
  assert.equal(amber.path, "src/a.ts");
  assert.equal(
    amber.detail,
    `Declared and never used, worth a look: src/a.ts: ${unused} (+1 more)`,
  );
  assert.equal(
    checkStripState(changeChecks({ ...base, tsc: done([unused]) })),
    "clear",
    "nothing red: the change can be applied",
  );

  // A real type error alongside: red, and the unused declaration does not hide it.
  const missing =
    "TS2305 at line 3: Module './rules' has no exported member 'validatePass2Pardons'.";
  const red = row(changeChecks({ ...base, tsc: done([unused, missing]) }), "types");
  assert.equal(red.status, "fail");
  assert.match(red.detail, /TS2305/);
  assert.doesNotMatch(red.detail, /TS6196/);

  assert.equal(isUnusedIssue(unused), true);
  assert.equal(
    isUnusedIssue("TS6138 at line 4: Property 'x' is declared but its value is never read."),
    true,
  );
  assert.equal(isUnusedIssue(missing), false);
  assert.equal(isUnusedIssue("TS61330 at line 1: not a real code"), false);
});

test("the fix prompt carries what the editor saw: every issue, the stack, the code", () => {
  const files = { "src/a.ts": "export const a = 1;\n" };
  const edits = [edit("src/a.ts", "export const a = 1;\nexport const b = ;\n", files["src/a.ts"])];
  const browser: BrowserTests = {
    state: "done",
    script: "test",
    passed: false,
    detail: "adds: AssertionError",
    evidence: "✖ adds\nAssertionError: 3 !== 4\n  at src/a.ts:2:5 (add)",
  };
  const rows = changeChecks({ files, edits, render: null, browser });
  const prompt = lookPrompt(rows);
  assert.match(prompt, /^Parses: /);
  assert.match(
    prompt,
    /Tests pass: npm run test fails in the browser/,
    "every red row, not only the first",
  );
  assert.match(prompt, /What the editor saw:\n\[Parses\]\nsrc\/a\.ts: .*line 2/);
  assert.match(prompt, />\s+2 \| export const b = ;/, "the code at the first issue");
  assert.match(
    prompt,
    /\[Tests pass\]\n✖ adds\nAssertionError: 3 !== 4\n {2}at src\/a\.ts:2:5 \(add\)/,
  );
  assert.match(prompt, /Fix only this with propose_edit/);
});

test("an amber row sends no evidence: it was failing before, and is not this change's to fix", () => {
  const browser: BrowserTests = {
    state: "done",
    script: "test",
    passed: false,
    detail: "x",
    preexisting: true,
    evidence: "old stack",
  };
  const rows = changeChecks({ files: {}, edits: [], render: null, browser });
  assert.doesNotMatch(lookPrompt(rows), /old stack/);
});

test("a removed file still imported fails Imports in the file that imports it, though that file is not edited", () => {
  const removal: ProposedEdit = { ...edit("src/b.ts", "", FILES["src/b.ts"]), deleted: true };
  assert.deepEqual(importersOfRemoved(FILES, [removal]), ["src/a.ts"]);
  const rows = changeChecks({ files: FILES, edits: [removal], render: null });
  assert.equal(row(rows, "imports").status, "fail");
  assert.equal(row(rows, "imports").path, "src/a.ts");
  // Fixed in the same change, the importer is the change's own and nothing else is added.
  const fixed = edit("src/a.ts", "export const a = 2;\n", FILES["src/a.ts"]);
  assert.deepEqual(importersOfRemoved(FILES, [removal, fixed]), []);
  assert.equal(
    row(changeChecks({ files: FILES, edits: [removal, fixed], render: null }), "imports").status,
    "pass",
  );
});

test("Apply anyway keeps a red change, never one still being checked", () => {
  assert.equal(mayApply("failed"), false);
  assert.equal(mayApply("failed", true), true);
  assert.equal(mayApply("clear"), true);
  assert.equal(mayApply("clear", true), true);
  assert.equal(mayApply("running", true), false);
  assert.equal(mayApply(null, true), false);
});

test("an unknown that tsc-core traced to a package not installed is told apart from other errors", () => {
  assert.equal(
    isUntypedIssue(
      `TS18046 at line 4: 'until' is of type 'unknown'. (through "react", which is not installed)`,
    ),
    true,
  );
  assert.equal(isUntypedIssue("TS18046 at line 4: 'e' is of type 'unknown'."), false);
  assert.equal(
    isUntypedIssue(`TS2322 at line 2: Type 'string' is not assignable to type 'number'.`),
    false,
  );
});
