import assert from "node:assert/strict";
import { test } from "node:test";

const page = new EventTarget();
Object.assign(globalThis, { window: page });
const { pressedAgain } = await import("./pressed-again.ts");

const press = (type: string, how: object) =>
  page.dispatchEvent(Object.assign(new Event(type), how));
const click = (x: number, y = 0) => press("pointerdown", { clientX: x, clientY: y });
const key = (name: string, repeat = false) => press("keydown", { key: name, repeat });

let clock = 0;
/** Whether a button that decides, pressed this way so many milliseconds after the last time, is heeded. */
const heeded = (after: number, ...presses: Array<() => void>) => {
  for (const begin of presses) begin();
  return !pressedAgain((clock += after));
};
/** A press that has nothing to do with the ones before it. */
const start = (begin: () => void) => assert.ok(heeded(60_000, begin));

test("a double click and a held key count once, a press after a look at what came counts again", () => {
  const presses = [0, 180, 2_000, 2_400, 2_430, 2_460, 3_000, 3_500, 5_000];
  assert.deepEqual(
    presses.filter((at) => !pressedAgain(at)),
    [0, 2_000, 5_000],
  );
});

test("a press is meant, however quick, when something else was pressed in between", () => {
  const apply = () => click(900, 700);
  start(apply);
  assert.ok(!heeded(150, apply));
  // Another copy's tab, then its Apply.
  assert.ok(heeded(200, () => click(300, 80), apply));
  // The agent board by its keys, and a run on it.
  assert.ok(
    heeded(
      200,
      () => key("Control"),
      () => key("B"),
      () => click(500, 300),
      apply,
    ),
  );
  // The same keys, with the way to another change between them.
  start(() => key("Enter"));
  assert.ok(
    heeded(
      200,
      () => key("F8"),
      () => key("Enter"),
    ),
  );
  // What came in between belongs to that press alone.
  start(apply);
  assert.ok(heeded(200, () => click(300, 80), apply));
  assert.ok(!heeded(150, apply));
});

test("the same press goes on being one, also where a repeat of it reached no such button", () => {
  start(() => click(900, 700));
  assert.ok(
    !heeded(
      400,
      () => click(903, 698),
      () => click(898, 702),
    ),
  );
  // Enter with Ctrl, pressed anew each time, and then held down.
  const apply = [() => key("Control"), () => key("Enter")];
  start(apply[1]!);
  assert.ok(!heeded(400, ...apply, ...apply));
  assert.ok(
    !heeded(
      400,
      () => key("Enter", true),
      () => key("Enter", true),
    ),
  );
});

test("another such button right after it is not meant either", () => {
  start(() => click(900, 700));
  assert.ok(!heeded(300, () => click(100, 100)));
});
