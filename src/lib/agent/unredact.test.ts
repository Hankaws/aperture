import { test } from "node:test";
import assert from "node:assert/strict";
import { redactSecrets } from "../security/redact.ts";
import { REDACTED_LINE_NOTE, restoreRedacted } from "./unredact.ts";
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

test("an edit that rewrites the hidden line is blocked with a note on that line", () => {
  const shown = redactSecrets(real, "src/login.tsx");
  const changed = shown.replace(
    /^const apiKey = .*$/m,
    'const apiKey = "[redacted]"; // rotate me',
  );
  const [out] = restoreRedacted([edit(shown, changed)], { "src/login.tsx": real });
  assert.equal(out!.newText, changed);
  assert.equal(out!.notes?.length, 1);
  assert.equal(out!.notes![0]!.text, REDACTED_LINE_NOTE);
  assert.equal(out!.notes![0]!.type, "add");
  assert.match(out!.notes![0]!.excerpt, /rotate me/);
  // Seen twice (a streamed update, then done), it still has one note.
  assert.equal(restoreRedacted(out ? [out] : [], { "src/login.tsx": real })[0]!.notes?.length, 1);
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
