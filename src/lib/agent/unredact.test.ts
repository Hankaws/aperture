import { test } from "node:test";
import assert from "node:assert/strict";
import { redactSecrets } from "../security/redact.ts";
import {
  REDACTED_COPY_NOTE,
  REDACTED_GONE_NOTE,
  REDACTED_LINE_NOTE,
  losesValue,
  restoreRedacted,
  takesValue,
} from "./unredact.ts";
import type { ProposedEdit } from "../workspace/types.ts";

const KEY = 'const apiKey = "sk-live-abcdefghijklmnop1234";';
const real = `${KEY}\nexport function Login() {\n  return <button>Sign in</button>;\n}\n`;

function edit(oldText: string, newText: string, over: Partial<ProposedEdit> = {}): ProposedEdit {
  return {
    id: "e1",
    path: "src/login.tsx",
    oldText,
    newText,
    description: "Rename",
    status: "pending",
    ...over,
  };
}

test("an edit made on the redacted copy keeps the real line it did not touch", () => {
  const shown = redactSecrets(real, "src/login.tsx");
  assert.notEqual(shown, real);
  const [out] = restoreRedacted([edit(shown, shown.replace("Sign in", "Log in"))], {
    "src/login.tsx": real,
  });
  assert.equal(out!.oldText, real);
  assert.equal(out!.newText, real.replace("Sign in", "Log in"));
  assert.ok(!out!.newText.includes("[redacted"));
  assert.equal(out!.notes, undefined);
});

test("two edits to one file both keep the real line", () => {
  const shown = redactSecrets(real, "src/login.tsx");
  const first = shown.replace("Sign in", "Log in");
  const second = first.replace("Login()", "SignIn()");
  const out = restoreRedacted([edit(shown, first), edit(first, second, { id: "e2" })], {
    "src/login.tsx": real,
  });
  assert.equal(out[0]!.newText, real.replace("Sign in", "Log in"));
  assert.equal(out[1]!.oldText, out[0]!.newText);
  assert.equal(out[1]!.newText, real.replace("Sign in", "Log in").replace("Login()", "SignIn()"));
});

test("a follow-up's edit, folded onto a staged one, keeps the real line", () => {
  // The staged edit holds real text; the loop folds the follow-up into it, keeping its oldText.
  const staged = edit(real, real.replace("Sign in", "Log in"), { id: "p1" });
  const followed = redactSecrets(staged.newText, "src/login.tsx").replace("Login()", "SignIn()");
  const [out] = restoreRedacted([edit(real, followed, { id: "e2" })], { "src/login.tsx": real }, [
    staged,
  ]);
  assert.equal(out!.oldText, real);
  assert.equal(out!.newText, real.replace("Sign in", "Log in").replace("Login()", "SignIn()"));
});

test("it does so for a long file, for the last of many, and on a file edited by hand since", () => {
  const long = `${real}${"// a line of its own\n".repeat(2_000)}`;
  assert.ok(long.length > 40_000);
  const others = Array.from({ length: 12 }, (_, i) =>
    edit("a\n", "b\n", { id: `o${i}`, path: `src/${i}.ts` }),
  );
  const staged = edit(long, long.replace("Sign in", "Log in"), { id: "p1" });
  const followed = redactSecrets(staged.newText, "src/login.tsx").replace("Login()", "SignIn()");
  const files = {
    ...Object.fromEntries(others.map((other) => [other.path, other.oldText])),
    "src/login.tsx": `${long}// typed since\n`,
  };
  const [out] = restoreRedacted([edit(long, followed, { id: "e2" })], files, [...others, staged]);
  assert.equal(out!.oldText, long);
  assert.equal(out!.newText, staged.newText.replace("Login()", "SignIn()"));
  assert.equal(out!.notes, undefined);
});

test("a background job's edit, folded onto a staged one it was sent, keeps the real line", () => {
  // The job answers with its own edits alone: the staged one may be applied or gone by now.
  const staged = edit(real, real.replace("Sign in", "Log in"));
  const followed = redactSecrets(staged.newText, "src/login.tsx").replace("Login()", "SignIn()");
  const [out] = restoreRedacted([edit(real, followed)], { "src/login.tsx": real });
  assert.equal(out!.oldText, real);
  assert.equal(out!.newText, staged.newText.replace("Login()", "SignIn()"));
  assert.equal(out!.notes, undefined);
});

test("the word [redacted] in a file that hides nothing is the agent's own", () => {
  const plain = edit("a\n", "a [redacted] line\n", { path: "notes.md" });
  assert.equal(restoreRedacted([plain], { "notes.md": "a\n" })[0], plain);
});

test("an edit that cannot be carried over is held up when it would write [redacted]", () => {
  const shown = redactSecrets(real, "src/login.tsx");
  const late = edit(shown, shown.replace("Sign in", "Log in"));
  const [out] = restoreRedacted([late], { "src/login.tsx": `${real}// typed since\n` });
  assert.equal(out!.newText, late.newText);
  assert.equal(out!.notes?.[0]?.text, REDACTED_LINE_NOTE);
  // The file says [redacted] itself: nothing is lost.
  const own = "a [redacted] line\nb\n";
  const plain = edit("older\n", own.replace("b", "c"), { path: "notes.md" });
  assert.equal(restoreRedacted([plain], { "notes.md": own })[0], plain);
});

test("a staged edit sent back unchanged stays as it is", () => {
  const staged = edit(real, real.replace("Sign in", "Log in"), { id: "p1" });
  const [out] = restoreRedacted([staged], { "src/login.tsx": real }, [staged]);
  assert.equal(out!.newText, staged.newText);
  assert.equal(out!.notes, undefined);
});

test("an edit on the hidden line that leaves its value alone keeps it", () => {
  const shown = redactSecrets(real, "src/login.tsx");
  const beside = (text: string) =>
    text.replace(/^const (apiKey.*)$/m, "  export const $1 // rotate me");
  const [out] = restoreRedacted([edit(shown, beside(shown))], { "src/login.tsx": real });
  assert.equal(out!.newText, beside(real));
  assert.equal(out!.notes, undefined);
});

test("an edit that gives a hidden value another name is blocked with a note on that line", () => {
  const shown = redactSecrets(real, "src/login.tsx");
  const changed = shown.replace("const apiKey", "const serviceToken");
  const [out] = restoreRedacted([edit(shown, changed)], { "src/login.tsx": real });
  assert.equal(out!.newText, changed);
  assert.equal(out!.notes?.length, 1);
  assert.equal(out!.notes![0]!.text, REDACTED_LINE_NOTE);
  assert.equal(out!.notes![0]!.type, "add");
  assert.match(out!.notes![0]!.excerpt, /serviceToken/);
  assert.ok(losesValue(out!));
  // Seen twice (a streamed update, then done), it still has one note.
  assert.equal(restoreRedacted(out ? [out] : [], { "src/login.tsx": real })[0]!.notes?.length, 1);
});

test("an edit that takes a hidden value out says so, without the value", () => {
  const shown = redactSecrets(real, "src/login.tsx");
  const lookup = (text: string) => text.replace(/^const apiKey.*$/m, "const apiKey = env.API_KEY;");
  const [out] = restoreRedacted([edit(shown, lookup(shown))], { "src/login.tsx": real });
  assert.equal(out!.oldText, real);
  assert.equal(out!.newText, lookup(real));
  assert.deepEqual(
    out!.notes?.map(({ text, type, excerpt }) => ({ text, type, excerpt })),
    [{ text: REDACTED_GONE_NOTE, type: "add", excerpt: "const apiKey = env.API_KEY;" }],
  );
  assert.ok(takesValue(out!) && !losesValue(out!));
  // Seen again on the real text, it still has one note.
  assert.equal(restoreRedacted([out!], { "src/login.tsx": real })[0]!.notes?.length, 1);
});

test("a second [redacted] in the same file is held up, and the first keeps its value", () => {
  const shown = redactSecrets(real, "src/login.tsx");
  const copied = shown.replace("return", 'const spare = { apiKey: "[redacted]" };\n  return');
  const [out] = restoreRedacted([edit(shown, copied)], { "src/login.tsx": real });
  assert.ok(out!.newText.startsWith(KEY));
  assert.ok(losesValue(out!));
  assert.match(out!.notes![0]!.excerpt, /spare/);
});

test("edits on files with nothing redacted, or changed for another reason, pass through", () => {
  const plain = "export const a = 1;\n";
  const same = edit(plain, "export const a = 2;\n", { path: "src/a.ts" });
  assert.equal(restoreRedacted([same], { "src/a.ts": plain })[0], same);
  const stale = edit("something else\n", "x\n");
  assert.equal(restoreRedacted([stale], { "src/login.tsx": real })[0], stale);
});

test("a new file and a removed file pass through", () => {
  const created = edit("", "export {};\n", { path: "src/new.ts" });
  const removed = edit(redactSecrets(real, "src/login.tsx"), "", { deleted: true });
  const out = restoreRedacted([created, removed], { "src/login.tsx": real });
  assert.equal(out[0], created);
  assert.equal(out[1], removed);
});

test("a private key block above an edit comes back whole", () => {
  const pem =
    'const pem = `-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----`;\n\nexport const label = "Sign in";\n';
  const shown = redactSecrets(pem, "src/k.ts");
  const [out] = restoreRedacted(
    [edit(shown, shown.replace("Sign in", "Log in"), { path: "src/k.ts" })],
    { "src/k.ts": pem },
  );
  assert.equal(out!.newText, pem.replace("Sign in", "Log in"));
});

test("a moved file keeps its hidden value, with its new imports and what was edited since", () => {
  const file = `import { a } from "./a";\n${real}`;
  const shown = redactSecrets(file, "src/login.tsx");
  const removed = edit(shown, "", { id: "e0", deleted: true });
  const moved = shown.replace("./a", "../a").replace("Sign in", "Log in");
  const arrived = edit("", moved, { path: "src/ui/login.tsx", movedFrom: "src/login.tsx" });
  const [gone, out] = restoreRedacted([removed, arrived], { "src/login.tsx": file });
  assert.equal(gone, removed);
  assert.equal(out!.newText, file.replace("./a", "../a").replace("Sign in", "Log in"));
  assert.equal(out!.oldText, "");
  assert.equal(out!.notes, undefined);
  // Seen again on the real text (a job that is opened), it stays as it is.
  assert.equal(restoreRedacted([out!], { "src/login.tsx": file })[0], out);
});

test("each file of a moved folder gets its own value back", () => {
  const files = {
    "config/dev.ts": 'export const password = "dev-horse-battery";\n',
    "config/live.ts": 'export const password = "live-horse-battery";\n',
  };
  const edits = Object.keys(files).map((from) =>
    edit("", redactSecrets(files[from as keyof typeof files], from), {
      path: `src/${from}`,
      movedFrom: from,
    }),
  );
  assert.deepEqual(
    restoreRedacted(edits, files).map((out) => out.newText),
    Object.values(files),
  );
});

test("a new file that copies a hidden line is held up, and one with its own [redacted] is not", () => {
  const shown = redactSecrets(real, "src/login.tsx");
  const hidden = shown.split("\n")[0]!;
  // Copied by hand, or given another name on the way: the value cannot be told.
  const copied = edit("", `  ${hidden}\n`, { path: "src/config.ts" });
  const changed = edit("", shown.replace("const apiKey", "const serviceToken"), {
    path: "src/ui/login.tsx",
    movedFrom: "src/login.tsx",
  });
  for (const [file, note, name] of [
    [copied, REDACTED_COPY_NOTE, /apiKey/],
    [changed, REDACTED_LINE_NOTE, /serviceToken/],
  ] as const) {
    const [out] = restoreRedacted([file], { "src/login.tsx": real });
    assert.equal(out!.newText, file.newText);
    assert.equal(out!.notes?.[0]?.text, note, file.path);
    assert.match(out!.notes![0]!.excerpt, name);
    // Seen twice (a streamed update, then done), it still has one note.
    assert.equal(restoreRedacted([out!], { "src/login.tsx": real })[0]!.notes!.length, 1);
  }
  const own = edit("", 'log("[redacted]");\n', { path: "src/log.ts" });
  assert.equal(restoreRedacted([own], { "src/login.tsx": real })[0], own);
});

test("a hidden value on its way to another file is held up, however the agent writes it there", () => {
  const files = { "src/login.tsx": real, "src/use.ts": "export const uses = 1;\n" };
  const written = (path: string, text: string) =>
    restoreRedacted([edit(files[path as keyof typeof files] ?? "", text, { path })], files)[0]!;
  for (const [path, text, line] of [
    ["src/env.ts", 'export default { API_KEY: "[redacted]" };\n', /API_KEY/],
    ["deploy.yml", "env:\n  API_KEY:\n    [redacted]\n", /^ {4}\[redacted\]$/],
    [
      "src/use.ts",
      'export const uses = 1;\nexport const token = { secret: "[redacted]" };\n',
      /token/,
    ],
    ["deploy.txt", "URL=https://api.example.com/?API_KEY=[redacted]\n", /URL/],
  ] as const) {
    const out = written(path, text);
    assert.equal(out.notes?.[0]?.text, REDACTED_COPY_NOTE, path);
    assert.match(out.notes![0]!.excerpt, line);
    assert.equal(out.newText, text);
  }
});

test("a project that says [redacted] itself may get more of it", () => {
  const files = {
    "src/login.tsx": real,
    "src/log.ts": 'export const hide = () => "[redacted]";\n',
  };
  const shown = redactSecrets(real, "src/login.tsx");
  const own = edit("", 'assert.deepEqual(hidden, { password: "[redacted]" });\n', {
    path: "src/log.test.ts",
  });
  assert.equal(restoreRedacted([own], files)[0], own);
  // A line as the agent was shown it is still a value that is not its own.
  const copied = edit("", `${shown.split("\n")[0]}\n`, { path: "src/config.ts" });
  assert.ok(losesValue(restoreRedacted([copied], files)[0]!));
});
