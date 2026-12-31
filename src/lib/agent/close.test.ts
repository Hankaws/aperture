import assert from "node:assert/strict";
import test from "node:test";
import { closeLine, replyClose } from "./close.ts";

test("a reply ends on the check, and a model's done is not the last word", () => {
  assert.equal(closeLine({ status: "passed" }), "Checked. Nothing new failed. Apply is yours.");
  assert.equal(closeLine({ status: "failed" }), "Not done. A check is red, so Apply stays off.");
  assert.equal(
    closeLine({ status: "failed", preexisting: true }),
    "Checked. Nothing new failed. Apply is yours.",
  );
  assert.equal(
    replyClose("I updated the total.\n\nDone.", { status: "failed" }),
    "I updated the total.\n\nNot done. A check is red, so Apply stays off.",
  );
  assert.equal(
    replyClose("Done.", { status: "passed" }),
    "Checked. Nothing new failed. Apply is yours.",
  );
});

test("where the server ran no check, the reply leaves the verdict to the editor's checks", () => {
  for (const none of [{ status: "not_run" as const }, null, undefined]) {
    assert.equal(closeLine(none), null);
    assert.equal(replyClose("The total is a sum.\n\nDone.", none), "The total is a sum.");
    assert.equal(replyClose("Done.", none), "The change is staged.");
  }
});
