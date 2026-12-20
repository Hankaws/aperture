import assert from "node:assert/strict";
import test from "node:test";
import { closeLine, replyClose } from "./close.ts";

test("a reply ends on the check, and a model's done is not the last word", () => {
  assert.equal(closeLine({ status: "passed" }), "Checked. Nothing new failed. Apply is yours.");
  assert.equal(closeLine({ status: "failed" }), "Not done. A check is red, so Apply stays off.");
  assert.equal(closeLine({ status: "not_run" }), "Not checked. Aperture does not call this done.");
  assert.equal(
    replyClose("I updated the total.\n\nDone.", { status: "failed" }),
    "I updated the total.\n\nNot done. A check is red, so Apply stays off.",
  );
  assert.equal(
    replyClose("Done.", { status: "not_run" }),
    "Not checked. Aperture does not call this done.",
  );
  const kept = replyClose("The total is a sum.", null);
  assert.match(kept, /^The total is a sum/);
  assert.match(kept, /Not checked/);
});
