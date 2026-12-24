/** Where nothing can stop work halfway. In a file of its own: what can stop it is looked up once. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stretch, within } from "./time-limit.ts";
import { matchEach } from "./timed-match.ts";

const { getBuiltinModule } = process;
test.before(() => void Object.assign(process, { getBuiltinModule: undefined }));
test.after(() => void Object.assign(process, { getBuiltinModule }));

/** A pattern that takes `ms` for each text. */
function slowly(ms: number): RegExp {
  const pattern = /b/;
  pattern.test = (text) => {
    const until = performance.now() + ms;
    while (performance.now() < until);
    return text.includes("b");
  };
  return pattern;
}

test("work goes on to its end, and nothing after it starts", () => {
  const time = stretch(20);
  assert.deepEqual(
    within(time, () => slowly(40).test("abc")),
    { value: true },
  );
  assert.equal(
    within(time, () => assert.fail("no time left")),
    null,
  );
});

test("the time is looked at between two texts", () => {
  assert.deepEqual(matchEach(/b/, ["abc", "xyz"], stretch(5_000)), [true, false]);
  let tried = 0;
  const pattern = slowly(20);
  const { test: match } = pattern;
  pattern.test = (text) => {
    tried += 1;
    return match(text);
  };
  assert.equal(matchEach(pattern, Array<string>(1_000).fill("abc"), stretch(50)), null);
  assert.ok(tried > 0 && tried <= 4, `${tried} texts`);
});
