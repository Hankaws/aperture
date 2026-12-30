import assert from "node:assert/strict";
import { test } from "node:test";
import { filesFromCheckpoint, filesFromEdits, htmlDiffReport } from "./diff-report.ts";
import type { Checkpoint, ProposedEdit } from "./types.ts";

test("filesFromEdits keeps the first oldText when the same path is edited twice", () => {
  const edits: ProposedEdit[] = [
    {
      id: "1",
      path: "a.ts",
      oldText: "one",
      newText: "two",
      description: "first",
      status: "pending",
    },
    {
      id: "2",
      path: "a.ts",
      oldText: "two",
      newText: "three",
      description: "second",
      status: "pending",
    },
  ];
  const files = filesFromEdits(edits);
  assert.equal(files.length, 1);
  assert.equal(files[0]?.oldText, "one");
  assert.equal(files[0]?.newText, "three");
});

test("htmlDiffReport paints add and del and escapes markup", () => {
  const html = htmlDiffReport({
    title: "Fix listTasks",
    workspace: "harbor-api",
    files: [
      {
        path: "src/store.ts",
        oldText: "return tasks;\n<script>",
        newText: "return tasks.slice(offset);\n<script>",
      },
    ],
  });
  assert.match(html, /src\/store\.ts/);
  assert.match(html, /class="ln add"/);
  assert.match(html, /class="ln del"/);
  assert.equal(html.includes("<" + "script>"), false);
  assert.equal(html.includes("\u0026lt;script\u0026gt;"), true);
  assert.match(html, /\+1 −1/);
});

test("a checkpoint from before it kept what it left takes the text from the chat, not from the live file", () => {
  const ck: Checkpoint = {
    id: "ck_1",
    createdAt: 1,
    label: "fix",
    messageId: "a_1",
    before: { "a.ts": "old-live" },
  };
  const files = filesFromCheckpoint(
    ck,
    [
      {
        id: "a_1",
        role: "assistant",
        content: "done",
        createdAt: 1,
        edits: [
          {
            id: "e",
            path: "a.ts",
            oldText: "before",
            newText: "after",
            description: "d",
            status: "applied",
          },
        ],
      },
    ],
    { "a.ts": "now" },
  );
  assert.equal(files[0]?.oldText, "before");
  assert.equal(files[0]?.newText, "after");
});

test("a run is reported from what it left, so after a reload too, and without what was refused", () => {
  const ck: Checkpoint = {
    ...{ id: "ck_1", createdAt: 1, label: "fix", messageId: "a_1" },
    before: { "a.ts": "one", "b.ts": "b" },
    left: { "a.ts": "two" },
  };
  const edit = { description: "d", status: "applied" as const };
  // As the browser gives the chat back: the counts of a finished change, not its texts.
  const trimmed = { oldText: "", newText: "", trimmed: true as const };
  const reply = {
    ...{ id: "a_1", role: "assistant" as const, content: "done", createdAt: 1 },
    edits: [
      { ...edit, ...trimmed, id: "e1", path: "a.ts" },
      { ...edit, ...trimmed, id: "e2", path: "b.ts" },
      { ...edit, id: "e3", path: "c.ts", oldText: "", newText: "no", status: "rejected" as const },
    ],
  };
  assert.deepEqual(filesFromCheckpoint(ck, [reply], { "a.ts": "three", "b.ts": "bee" }), [
    { path: "a.ts", oldText: "one", newText: "two" },
    // Nothing says what the run left here: the file as it is now is all there is.
    { path: "b.ts", oldText: "b", newText: "bee" },
  ]);
});

test("a direct change is reported as it left its files, not with what was typed since", () => {
  const ck: Checkpoint = {
    ...{ id: "ck_1", createdAt: 1, label: "Replace", messageId: null },
    before: { "a.ts": "one", "gone.ts": "text", "made.ts": null },
    left: { "a.ts": "two", "gone.ts": null, "made.ts": "new" },
  };
  const now = { "a.ts": "two, and more", "gone.ts": "made again", "made.ts": "new!" };
  assert.deepEqual(filesFromCheckpoint(ck, [], now), [
    { path: "a.ts", oldText: "one", newText: "two" },
    { path: "gone.ts", oldText: "text", newText: "" },
    { path: "made.ts", oldText: "", newText: "new" },
  ]);
  // Saved before `left` was kept: the file as it is now is all there is.
  const { left: _, ...old } = ck;
  assert.equal(filesFromCheckpoint(old, [], now)[0]!.newText, "two, and more");
});
