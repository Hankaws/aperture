import assert from "node:assert/strict";
import test from "node:test";
import { TAB_PREFIX_CHARS, TAB_SUFFIX_CHARS, tabContext } from "./tab-context.ts";

test("a key near the cursor is redacted before Tab sends it", () => {
  const context = tabContext(
    "src/config.ts",
    'const apiKey = "sk-live-abcdefghijklmnop1234";\nconst x = ',
    ";",
  );
  assert.ok(context);
  assert.doesNotMatch(context.prefix, /sk-live-abcdefghijklmnop1234/);
  assert.match(context.prefix, /\[redacted\]/);
});

test("plain code goes out as it is", () => {
  const code = "function add(a, b) {\n  return a + b;\n}\n";
  assert.deepEqual(tabContext("src/add.ts", code, "\nexport { add };"), {
    prefix: code,
    suffix: "\nexport { add };",
  });
});

test("only the window around the cursor is sent: the end of the prefix, the start of the suffix", () => {
  const prefix = "a".repeat(4000) + "b".repeat(1000);
  const suffix = "c".repeat(400) + "d".repeat(600);
  const context = tabContext("src/long.ts", prefix, suffix)!;
  assert.equal(context.prefix.length, TAB_PREFIX_CHARS);
  assert.ok(context.prefix.endsWith("b".repeat(1000)));
  assert.equal(context.suffix, "c".repeat(TAB_SUFFIX_CHARS));
});

test("a private key cut by the window sends nothing; a whole one is redacted", () => {
  const cut = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----\nconst x = ";
  assert.equal(tabContext("src/keys.ts", cut, ""), null);
  const whole =
    "const pem = `-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----`;\nconst y = ";
  const context = tabContext("src/keys.ts", whole, "");
  assert.ok(context);
  assert.match(context.prefix, /\[redacted private key\]/);
  assert.doesNotMatch(context.prefix, /MIIEvQIBADANBgkqhkiG9w0BAQEFAASC/);
});

test("while a password is typed nothing is sent, and around it the rest is", () => {
  const typed = (before: string, after: string) => tabContext("src/db.ts", before, after);
  const line = 'const db = { user: "app", password: "';
  for (const word of ["", "c", "corre", "correct-hor", "correct-horse"])
    assert.equal(typed(line + word, '" };'), null, word);
  assert.equal(typed(`${line}correct`, '-horse" };'), null);
  assert.deepEqual(typed('const db = { user: "', 'app", password: "correct-horse" };\n'), {
    prefix: 'const db = { user: "',
    suffix: 'app", password: "[redacted]" };\n',
  });
  assert.equal(typed(`${line}correct-horse" };`, "\n")?.prefix, `${line}[redacted]" };`);
  assert.equal(tabContext("app.yml", "db:\n  password: co", "\n"), null);
});

test("where code gives the password there is something to suggest", () => {
  for (const before of ["const password = ", "login({ user, password: acc", 'if (key === "'])
    assert.equal(tabContext("src/db.ts", before, "\n")?.prefix, before);
});

test("the text around the window tells what is in it", () => {
  const edge = (which: string) => `${"-".repeat(5)}${which} PRIVATE KEY${"-".repeat(5)}`;
  const body = Array.from({ length: 60 }, () => "aB3+/".repeat(12)).join("\n");
  const pem = `const pem = \`${edge("BEGIN")}\n${body}\n${edge("END")}\`;\n`;
  const after = tabContext("src/keys.ts", `${pem}const port = `, ";\n");
  assert.match(after!.prefix, /^const pem = `\[redacted private key\]`;\nconst port = $/);
  // The window alone would start in the middle of the key.
  const middle = pem.length - 300;
  assert.equal(tabContext("src/keys.ts", pem.slice(0, middle), pem.slice(middle)), null);
});

test("a secret file sends nothing", () => {
  assert.equal(tabContext(".env", "TOKEN=abcdefgh", ""), null);
});
