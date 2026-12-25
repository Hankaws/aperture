import assert from "node:assert/strict";
import { test } from "node:test";
import { aroundCursor, hiddenIn, shownPart, valuesOn, withoutQuoted } from "./hidden-in.ts";
import { redactSecrets } from "./redact.ts";

const PATH = "src/db.ts";
const LINE = 'const db = { user: "app", password: "correct-horse", port: 1 };';
const from = LINE.indexOf("correct-horse");
const to = from + "correct-horse".length;

/** Put together here, so that this file's own text holds no line that starts a key. */
const edge = (which: string) => `${"-".repeat(5)}${which} PRIVATE KEY${"-".repeat(5)}`;
const PEM = [edge("BEGIN"), "aB3+/".repeat(12), "short==", edge("END")].join("\n");

test("a hidden value is found where it is", () => {
  assert.deepEqual(hiddenIn(LINE, PATH), [{ from, to, mark: "[redacted]" }]);
  assert.deepEqual(hiddenIn("const port = 1;", PATH), []);
  const twice = `a\n${LINE}\nb: ${LINE}`;
  assert.deepEqual(
    hiddenIn(twice, PATH).map((value) => twice.slice(value.from, value.to)),
    ["correct-horse", "correct-horse"],
  );
});

test("a private key is one value over all its lines, and the lines keep their numbers", () => {
  const text = `const key = \`${PEM}\`;\n${LINE}\n`;
  const [key, ...rest] = hiddenIn(text, PATH);
  assert.equal(text.slice(key!.from, key!.to), PEM);
  assert.equal(key!.mark, "[redacted private key]\n\n\n");
  assert.equal(rest.length, 1);
  const shown = shownPart(text, hiddenIn(text, PATH));
  assert.equal(shown, redactSecrets(text, PATH, { keepLines: true }));
  assert.equal(shown.split("\n").length, text.split("\n").length);
});

test("part of a text hides what the whole of it hides", () => {
  const hidden = hiddenIn(LINE, PATH);
  const part = (start: number, end: number) => shownPart(LINE, hidden, { from: start, to: end });
  assert.equal(part(from, to), "[redacted]");
  assert.equal(part(from + 2, to - 2), "[redacted]");
  assert.equal(part(from - 11, from + 4), 'password: "[redacted]');
  assert.equal(part(to - 1, to + 8), '[redacted]", port:');
  assert.equal(part(0, 18), LINE.slice(0, 18));
  assert.equal(part(to, LINE.length), LINE.slice(to));
});

test("around the cursor nothing hidden is told, and in a hidden value nothing at all", () => {
  for (const at of [from + 1, from + 6, to]) assert.equal(aroundCursor(LINE, at, PATH), null);
  assert.deepEqual(aroundCursor(LINE, 6, PATH), {
    before: "const ",
    after: LINE.slice(6).replace("correct-horse", "[redacted]"),
  });
  const end = aroundCursor(LINE, LINE.length, PATH);
  assert.deepEqual(end, { before: LINE.replace("correct-horse", "[redacted]"), after: "" });
  assert.deepEqual(aroundCursor("let a = 1;", 4, PATH), { before: "let ", after: "a = 1;" });
});

test("a line that cannot be told apart is hidden whole", () => {
  assert.equal(valuesOn('a = "[redacted]"', 'b = "correct-horse"'), null);
  assert.equal(valuesOn("[redacted][redacted]", "correct-horse"), null);
  assert.deepEqual(valuesOn("plain", "plain"), []);
});

test("a message that quotes a hidden value does not say it", () => {
  const shown = withoutQuoted(LINE, PATH);
  const said = (value: string) => `Type '"${value}"' is not assignable to type '"app"'.`;
  assert.equal(shown(said("correct-horse")), said("[redacted]"));
  assert.equal(shown(said("app")), said("app"));
});
