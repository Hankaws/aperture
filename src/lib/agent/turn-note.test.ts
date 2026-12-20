import assert from "node:assert/strict";
import test from "node:test";
import { certSoonNote, daysUntil, joinNotes, slowNote } from "./turn-note.ts";

test("a short turn says nothing, and a long one names the model rather than the certificate", () => {
  assert.equal(slowNote(19_000), null);
  assert.match(slowNote(20_400) ?? "", /20 s/);
  assert.match(slowNote(20_400) ?? "", /not the certificate|smaller model/);
  assert.match(slowNote(9_000, 8_000) ?? "", /9 s/);
});

test("a certificate is named while there is time, and not once it is comfortable", () => {
  assert.equal(certSoonNote(15), null);
  assert.match(certSoonNote(14) ?? "", /14 days/);
  assert.match(certSoonNote(1) ?? "", /1 day\./);
  assert.match(certSoonNote(0) ?? "", /today/);
  assert.match(certSoonNote(-1) ?? "", /expired/);
  assert.equal(daysUntil("not a date"), null);
  const soon = daysUntil("Dec 22 00:00:00 2026 GMT", Date.parse("Dec 20 00:00:00 2026 GMT"));
  assert.equal(soon, 2);
  assert.equal(joinNotes(slowNote(21_000), certSoonNote(2))?.includes("21 s"), true);
});
