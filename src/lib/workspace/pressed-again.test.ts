import assert from "node:assert/strict";
import { test } from "node:test";
import { pressedAgain } from "./pressed-again.ts";

test("a double click and a held key count once, a press after a look at what came counts again", () => {
  const presses = [0, 180, 2_000, 2_400, 2_430, 2_460, 3_000, 3_500, 5_000];
  assert.deepEqual(
    presses.filter((at) => !pressedAgain(at)),
    [0, 2_000, 5_000],
  );
});
