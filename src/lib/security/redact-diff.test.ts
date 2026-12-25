import assert from "node:assert/strict";
import { test } from "node:test";
import { redactDiff } from "./redact-diff.ts";

/** Put together here, so that this file's own text holds no line that starts a key. */
const edge = (which: string) => `${"-".repeat(5)}${which} PRIVATE KEY${"-".repeat(5)}`;
const file = (path: string, ...rest: string[]) =>
  [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...rest, ""].join("\n");

test("a value is hidden on both sides of a change, by the file's kind", () => {
  const code = file(
    "src/db.ts",
    '@@ -3,3 +3,3 @@ const old = { password: "correct-horse" };',
    " export const db = {",
    '-  password: "correct-horse",',
    '+  password: "battery-staple",',
    "   port: password.length,",
  );
  const settings = file("app.yml", "@@ -1 +1,2 @@", " password: correct-horse", "+port: 1");
  assert.equal(
    redactDiff(code + settings),
    code.replace(/correct-horse|battery-staple/g, "[redacted]") +
      settings.replace("correct-horse", "[redacted]"),
  );
});

test("of a file that holds secrets only the name is there", () => {
  const plain = file("src/a.ts", "@@ -1 +1 @@", "-one", "+two", "\\ No newline at end of file");
  const secret = file(".env", "@@ -0,0 +1 @@", "+PORT=3000");
  const moved = file("notes.txt", "rename from .env.local", "@@ -1 +1 @@", " PORT=3000");
  const shown = redactDiff(secret + plain + moved);
  assert.doesNotMatch(shown, /3000/);
  assert.match(shown, /^diff --git a\/\.env b\/\.env\n(?:.*\n){2}\(It holds secrets/);
  assert(shown.includes(plain));
});

test("a private key goes over all its lines, also one the hunk starts in the middle of", () => {
  const body = "aB3+/".repeat(12);
  const lines = [edge("BEGIN"), body, body, edge("END")].map((line) => `+${line}`);
  const added = redactDiff(file("k.ts", "@@ -0,0 +1,5 @@", ...lines, "+const a = 1;"));
  assert.match(added, /\n\+\[redacted private key\]\n\+\n\+\n\+\n\+const a = 1;\n$/);
  const cut = redactDiff(file("k.ts", "@@ -2,3 +2,3 @@", ` ${body}`, ` ${edge("END")}`, "+a"));
  assert.doesNotMatch(cut, /aB3/);
  assert.match(cut, /\n\+a\n$/);
});

test("a diff with nothing to hide is as it was, and what is no diff too", () => {
  const plain = file("src/a.ts", "@@ -1,2 +1 @@ function a() {", " one", "-", "@@ -9 +8 @@", "+x");
  const binary = "diff --git a/a.png b/a.png\nBinary files a/a.png and b/a.png differ\n";
  for (const diff of [plain, binary + plain, "", "no diff"]) assert.equal(redactDiff(diff), diff);
});
