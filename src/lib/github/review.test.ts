import assert from "node:assert/strict";
import { test } from "node:test";
import { githubReview } from "./review.ts";
import type { ProposedEdit } from "../workspace/types.ts";

function edit(
  notes: ProposedEdit["notes"],
  status: ProposedEdit["status"] = "pending",
): ProposedEdit {
  return {
    id: "e1",
    path: "src/list.ts",
    oldText: "const n = 1;\n",
    newText: "const n = items.length;\nreturn n;\n",
    description: "Count the items",
    status,
    notes,
  };
}

test("githubReview turns a note on a new line into a pull request comment", () => {
  const review = githubReview([
    edit([
      {
        id: "n1",
        excerpt: "return n;",
        type: "add",
        text: "n can be undefined when items is empty.",
      },
    ]),
  ]);
  assert.ok(review);
  assert.equal(review.comments.length, 1);
  assert.equal(review.comments[0]?.line, 2);
  assert.equal(review.comments[0]?.side, "RIGHT");
  assert.match(review.body, /src\/list.ts:2/);
});

test("a note and its file read on GitHub as they do in the editor", () => {
  const note = {
    id: "n1",
    excerpt: "return n;",
    type: "add" as const,
    text: "Returns `Promise<T>`, not Promise<number>, under @Injectable.",
  };
  const review = githubReview([{ ...edit([note]), path: "src/__tests__/list.ts" }]);
  const said = "Returns `Promise<T>`, not Promise&lt;number&gt;, under `@Injectable`.";
  assert.deepEqual(review?.comments, [
    { path: "src/__tests__/list.ts", line: 2, side: "RIGHT", body: said },
  ]);
  assert.ok(review?.body.includes(`\n- src/\\_\\_tests\\_\\_/list.ts:2 ${said}`));
});

test("githubReview skips an applied edit and a note with no line", () => {
  assert.equal(
    githubReview([edit([{ id: "n", excerpt: "return n;", type: "add", text: "nope" }], "applied")]),
    null,
  );
  const review = githubReview([
    edit([
      { id: "n", excerpt: "not in the file", type: "add", text: "Still say it in the summary." },
    ]),
  ]);
  assert.ok(review);
  assert.equal(review.comments.length, 0);
  assert.match(review.body, /Still say it/);
});
