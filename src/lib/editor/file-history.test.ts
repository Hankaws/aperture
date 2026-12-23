import assert from "node:assert/strict";
import { test } from "node:test";
import { isolateHistory, redo, undo } from "@codemirror/commands";
import { Compartment, EditorState, type Transaction } from "@codemirror/state";
import { historyOf, keepHistory, showFile, type FileHistory } from "./file-history.ts";

/** The editor without its page: one state for every file, and the keys a person presses. */
function editor(first: string) {
  const conf = new Compartment();
  let state = EditorState.create({ doc: first, extensions: conf.of(historyOf(first)) });
  const dispatch = (tr: Transaction) => {
    state = tr.state;
  };
  const text = () => state.doc.toString();
  return {
    text,
    type: (insert: string) =>
      dispatch(
        state.update({
          changes: { from: state.doc.length, insert },
          annotations: isolateHistory.of("full"),
        }),
      ),
    undo: () => undo({ state, dispatch }) && text(),
    redo: () => redo({ state, dispatch }) && text(),
    leave: () => keepHistory(state, text()),
    show: (next: string, kept?: FileHistory) =>
      showFile(state, conf, { text: next, kept }, { effects: [] }).forEach(dispatch),
  };
}

test("Ctrl+Z after opening another file leaves that file alone", () => {
  const it = editor("notes\n");
  it.type("typed in the notes\n");
  it.show("# Readme\n");
  assert.equal(it.undo(), false);
  assert.equal(it.redo(), false);
  assert.equal(it.text(), "# Readme\n");
});

test("back in a file, Ctrl+Z and Ctrl+Y go on where they were", () => {
  const it = editor("");
  it.type("one\n");
  it.type("two\n");
  it.type("three\n");
  it.undo();
  const notes = it.leave();

  it.show("# Readme\n");
  it.type("More.\n");
  const readme = it.leave();

  it.show(notes.text, notes);
  assert.equal(it.text(), "one\ntwo\n");
  assert.equal(it.redo(), "one\ntwo\nthree\n");
  assert.equal(it.undo(), "one\ntwo\n");
  assert.equal(it.undo(), "one\n");
  assert.equal(it.undo(), "");
  assert.equal(it.undo(), false);

  it.show(readme.text, readme);
  assert.equal(it.undo(), "# Readme\n");
  assert.equal(it.undo(), false);
});

test("a file whose text changed meanwhile starts a new history", () => {
  const it = editor("const a = 1;\n");
  it.type("const b = 2;\n");
  const kept = it.leave();
  it.show("other\n");
  it.show("const a = 3;\n", kept);
  assert.equal(it.undo(), false);
  assert.equal(it.redo(), false);
  assert.equal(it.text(), "const a = 3;\n");
  it.type("// mine\n");
  assert.equal(it.undo(), "const a = 3;\n");
});

test("two files with the same text do not share a history", () => {
  const it = editor("");
  it.type("same\n");
  it.type("more\n");
  it.undo();
  it.show("same\n");
  assert.equal(it.undo(), false);
  assert.equal(it.redo(), false);
  assert.equal(it.text(), "same\n");
});
