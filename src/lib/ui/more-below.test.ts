import assert from "node:assert/strict";
import { test } from "node:test";
import { moreBelow, moreBelowLabel, type ScrollBox } from "./more-below.ts";

/** A box on screen from 100 to 400, holding 900px of content. */
function box(scrollTop: number, scrollHeight = 900): ScrollBox {
  return { top: 100, bottom: 400, scrollTop, clientHeight: 300, scrollHeight };
}

test("a box that does not scroll has nothing below", () => {
  assert.equal(moreBelow(box(0, 300), [{ top: 380, bottom: 420 }], []), null);
  assert.equal(moreBelow(box(0, 301), [{ top: 380, bottom: 420 }], []), null);
});

test("a box scrolled to its end has nothing below", () => {
  assert.equal(moreBelow(box(600), [], []), null);
  assert.equal(moreBelow(box(599), [], []), null);
});

test("rows past the bottom edge, or cut by it, count as below", () => {
  const checks = [
    { top: 120, bottom: 140 },
    { top: 390, bottom: 410 },
    { top: 500, bottom: 520 },
  ];
  const files = [
    { top: 700, bottom: 720 },
    { top: 720, bottom: 740 },
  ];
  assert.deepEqual(moreBelow(box(0), checks, files), { checks: 2, files: 2 });
});

test("a row under the hint counts as not yet seen", () => {
  const checks = [{ top: 360, bottom: 380 }];
  assert.deepEqual(moreBelow(box(0), checks, [], 0), { checks: 0, files: 0 });
  assert.deepEqual(moreBelow(box(0), checks, [], 40), { checks: 1, files: 0 });
});

test("the words name the checks first, then the files, then just that there is more", () => {
  assert.equal(moreBelowLabel({ checks: 1, files: 3 }), "1 more check below");
  assert.equal(moreBelowLabel({ checks: 2, files: 0 }), "2 more checks below");
  assert.equal(moreBelowLabel({ checks: 0, files: 1 }), "1 file below");
  assert.equal(moreBelowLabel({ checks: 0, files: 4 }), "4 files below");
  assert.equal(moreBelowLabel({ checks: 0, files: 0 }), "More below");
});
