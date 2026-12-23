import assert from "node:assert/strict";
import { test } from "node:test";
import { listFiles, openProject, type AcpProject } from "./files.ts";
import { followRun } from "./map.ts";
import type { AcpToolCallUpdate } from "./protocol.ts";

const READ = "fs/read_text_file";
const WRITE = "fs/write_text_file";
const files = { "src/a.ts": "one\ntwo\nthree\n", "src/b.ts": "b" };
const missing = "Resource not found: src/new.ts does not exist in this project.";

function open(project: Partial<AcpProject> = {}, mayWrite = true) {
  const opened = openProject({ files, ...project }, mayWrite, () => {});
  const text = (answer: ReturnType<typeof opened.answer>) => {
    assert(answer, "the request was not taken for one about a file");
    return "error" in answer ? answer.error.message : answer.result.content;
  };
  return {
    ...opened,
    read: (path: unknown, lines = {}) => text(opened.answer(READ, { path, ...lines })),
    write: (path: unknown, content: unknown) => text(opened.answer(WRITE, { path, content })),
  };
}

test("an agent reads the project's files, whole or by line, and nothing else", () => {
  const { answer, read } = open({ leftOut: ["data/big.json"] });
  assert.equal(read("/src/a.ts"), files["src/a.ts"]);
  assert.equal(read("src/a.ts", { line: null, limit: null }), files["src/a.ts"]);
  // Two reads side by side make the whole file again.
  assert.equal(read("/src/a.ts", { line: 1, limit: 2 }), "one\ntwo\n");
  assert.equal(read("/src/a.ts", { line: 3, limit: 2000 }), "three\n");
  assert.equal(read("/src/a.ts", { line: 0, limit: 1 }), "one\n");
  assert.equal(read("/src/a.ts", { limit: 0 }), "");
  assert.equal(read("/src/a.ts", { line: 4 }), "Not read: src/a.ts ends at line 3.");
  assert.equal(read("/.env"), "Not read: .env is a secrets file, which Aperture does not keep.");
  assert.equal(read("/../etc/passwd"), "Not read: /../etc/passwd is outside the project.");
  assert.equal(
    read("/data/big.json"),
    "Not read: data/big.json is too large to send to the agent. Edit it by hand.",
  );
  assert.equal(read("/src"), "Not read: src is a folder.");
  assert.equal(read("/constructor"), missing.replace("src/new.ts", "constructor"));
  assert.equal(read(undefined), "fs/read_text_file needs a path.");
  // Gemini CLI goes by these words, others by the number, to tell a new file from a failure.
  assert.deepEqual(answer(READ, { path: "/src/new.ts" }), {
    error: { code: -32002, message: missing },
  });
  assert.equal(answer("terminal/create", { path: "/src/a.ts" }), null);
});

test("what an agent writes is kept for it to read, and what it may not write is named", () => {
  const { answer, read, write, written, refused } = open({ leftOut: ["data/big.json"] });
  assert.deepEqual(answer(WRITE, { path: "/src/a.ts", content: "1\n" }), { result: {} });
  write("/src/a.ts", "2\n");
  write("/src/new.ts", "");
  assert.deepEqual([read("/src/a.ts"), read("/src/new.ts")], ["2\n", ""]);
  assert.deepEqual(
    [...written()],
    [
      ["src/a.ts", "2\n"],
      ["src/new.ts", ""],
    ],
  );
  assert.equal(files["src/a.ts"], "one\ntwo\nthree\n", "the project itself was changed");
  const no = [
    "Not staged: .env is a secrets file, which Aperture does not keep.",
    "Not staged: ../x is outside the project.",
    "Not staged: data/big.json is too large to send to the agent. Edit it by hand.",
    "Not staged: src is a folder.",
  ];
  assert.deepEqual(
    [".env", "../x", "data/big.json", "/src/"].map((path) => write(path, "x")),
    no,
  );
  assert.deepEqual([...refused.values()], no);
  assert.equal(write("/src/a.ts", undefined), "fs/write_text_file needs a path and content.");
  assert.equal(read("/src/a.ts"), "2\n");
});

test("a project does not grow past the files it can hold", () => {
  const full = Object.fromEntries(Array.from({ length: 158 }, (_, i) => [`f${i}.ts`, ""]));
  const { write, refused } = open({ files: full, leftOut: ["data/big.json"] });
  assert.equal(write("a.ts", "a"), undefined);
  assert.equal(write("b.ts", "b"), "Not staged: b.ts. A project holds at most 160 files.");
  assert.equal(write("a.ts", "again"), undefined);
  assert.equal(write("f1.ts", "changed"), undefined);
  assert.deepEqual([...refused.keys()], ["b.ts"]);
});

test("in Ask mode an agent reads, and writes nothing", () => {
  const { read, write, written, refused } = open({}, false);
  assert.equal(read("/src/b.ts"), "b");
  const no = "Not staged: src/b.ts. Ask mode does not edit.";
  assert.equal(write("/src/b.ts", "c"), no);
  assert.deepEqual([...refused.values()], [no]);
  assert.deepEqual([[...written()], read("/src/b.ts")], [[], "b"]);
});

test("a run reads a project a few times over, not without end", () => {
  const { read } = open({ files: { "a.txt": "x".repeat(200_000) } });
  let times = 0;
  while (read("a.txt")?.startsWith("x")) times++;
  assert.equal(times, 100);
  assert.equal(read("a.txt"), "Not read: this run has read as much as a run may.");
});

test("the agent is told which files there are", () => {
  assert.equal(
    listFiles({ files, leftOut: ["data/big.json"] }, "src/b.ts"),
    "The project's files, relative to your working directory:\nsrc/a.ts\nsrc/b.ts\n\n" +
      "Open in the editor: src/b.ts\n\nToo large to open: data/big.json",
  );
  assert.equal(
    listFiles({ files: { "a.ts": "" } }, "gone.ts"),
    "The project's files, relative to your working directory:\na.ts",
  );
  const waits = { id: "", oldText: "", newText: "", description: "", status: "pending" } as const;
  const waiting = [
    { ...waits, path: "a.ts" },
    { ...waits, path: "b.ts", deleted: true },
    { ...waits, path: "c.ts" },
  ];
  assert.equal(
    listFiles({ files: { "a.ts": "", "c.ts": "" }, waiting }),
    "The project's files, relative to your working directory:\na.ts\nc.ts\n\n" +
      "Changed already, though the person has yet to apply it: a.ts, c.ts\n\n" +
      "Removed already, though the person has yet to apply it: b.ts",
  );
  assert.equal(listFiles({ files: {} }), "");
});

const step = (toolCallId: string, status: string, content?: unknown[]) =>
  ({ sessionUpdate: "tool_call_update", toolCallId, status, content }) as AcpToolCallUpdate;
const diff = (path: string, oldText: string, newText: string) => [
  { type: "diff", path, oldText, newText },
];

test("a change the agent wrote and reported is made once", () => {
  const said: string[] = [];
  const run = followRun({ files }, (event) => event.type === "status" && said.push(event.text));
  // As the older Claude Code adapter does it: the lines, then the file, then that it is done.
  // The new lines hold the old ones, so making the change again would add a second "two and a half".
  const lines = diff("/src/a.ts", "two\n", "two\ntwo and a half\n");
  run.add(step("1", "pending", lines));
  run.file(READ, { path: "/src/a.ts" });
  const whole = "one\ntwo\ntwo and a half\nthree\n";
  assert.deepEqual(run.file(WRITE, { path: "/src/a.ts", content: whole }), { result: {} });
  run.add(step("1", "completed", lines));
  // Another file it only reports is staged as before.
  run.add(step("2", "completed", diff("src/b.ts", "b", "B")));
  // It asked about this one, wrote it, and never said it was done.
  run.ask({ ...step("3", "pending", diff("src/c.ts", "", "c")), title: "Add c.ts" });
  run.file(WRITE, { path: "/src/c.ts", content: "c" });
  // It may not write these two. The one it also reports is named once.
  run.file(WRITE, { path: "/src", content: "" });
  run.file(WRITE, { path: "/.env", content: "A=1" });
  run.add(step("4", "completed", diff("/.env", "", "A=1")));
  const { edits, refused } = run.end();
  assert.deepEqual(
    edits.map((edit) => [edit.path, edit.oldText, edit.newText, edit.status]),
    [
      ["src/a.ts", files["src/a.ts"], whole, "pending"],
      ["src/c.ts", "", "c", "pending"],
      ["src/b.ts", "b", "B", "pending"],
    ],
  );
  assert.deepEqual(refused, [
    "Not staged: src is a folder.",
    "Not staged: .env is a secrets file, which Aperture does not keep.",
  ]);
  const doing = ["Reading src/a.ts…", "Writing src/a.ts…", "Add c.ts…", "Writing src/c.ts…"];
  assert.deepEqual(said, doing, "a refused file was announced");
});

test("a file written back as it was is no change", () => {
  const run = followRun({ files }, () => {});
  run.file(WRITE, { path: "/src/b.ts", content: "B" });
  run.file(WRITE, { path: "/src/b.ts", content: "b" });
  assert.deepEqual(run.end().edits, []);
});
