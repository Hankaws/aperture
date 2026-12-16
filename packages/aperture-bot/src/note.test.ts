import assert from "node:assert/strict";
import { test } from "node:test";
import { noteAbout, noteOf, openNotes } from "./note.ts";

test("a reminder for when a pull request merges is a note, not a task", () => {
  assert.deepEqual(noteOf("when this pull request merges, remind me about the tests"), {
    when: "merge",
    about: "the tests",
    number: null,
  });
  assert.deepEqual(noteOf("remind me about the tests when #12 merges"), {
    when: "merge",
    about: "the tests",
    number: 12,
  });
  assert.equal(noteOf("when this merges, fix the tests"), null);
  assert.equal(noteOf("look at the login and fix it"), null);
});

test("a raised note is not waiting", () => {
  const open = "I'll remind you.\n\n<!-- aperture-note merge: the tests -->";
  const done = "This pull request merged.\n\n<!-- aperture-note merge done -->";
  assert.equal(noteAbout(open), "the tests");
  assert.equal(noteAbout(done), null);
  assert.deepEqual(openNotes([{ id: 4, body: open }, { id: 5, body: done }]), [{ id: 4, about: "the tests" }]);
});
