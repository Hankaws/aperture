/** Original synthetic projects for the separate, harder invariant suite. Do not
 * add these inputs to the frozen first suite or its baseline. */
import type { BenchEdit } from "../../cases.ts";
import type { AgentTask } from "../tasks.ts";

type Files = Record<string, string>;
const project = (name: string, files: Files): Files => ({
  "package.json": JSON.stringify(
    { name, private: true, type: "module", scripts: { test: "node --test" } },
    null,
    2,
  ),
  "tsconfig.json": JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "bundler",
        strict: true,
        noEmit: true,
      },
    },
    null,
    2,
  ),
  ...files,
});
const testFile = (from: string, body: string) =>
  `import { test } from "node:test";\nimport assert from "node:assert/strict";\n${from}\n${body}\n`;

const DOC_LOOKUP = `  return docs.find(doc => doc.id === id) ?? null;`;
const DOC_GUARD = `  if (!doc) return null;`;
const DOC_SCOPE = `  return docs.find(doc => doc.id === id && doc.tenant === actor.tenant) ?? null;`;
const DOC_ROLE = `  if (!doc || actor.role !== "editor") return null;`;
const DOC_BAD_ROLE = `  if (!doc || actor.role !== "viewer") return null;`;
const docs = `export type Actor = { tenant: string; role: "editor" | "viewer" };
export type Document = { id: string; tenant: string; title: string };

export function getDocument(docs: Document[], actor: Actor, id: string): Document | null {
${DOC_LOOKUP}
}

export function renameDocument(docs: Document[], actor: Actor, id: string, title: string): Document | null {
  const doc = getDocument(docs, actor, id);
${DOC_GUARD}
  doc.title = title;
  return doc;
}
`;
const docImports = `import { getDocument, renameDocument, type Actor, type Document } from "../src/documents.ts";`;

const RESERVE_BODY = `  const available = state.stock.get(sku) ?? 0;
  if (quantity > available) return { ok: false, reason: "insufficient" };
  const remaining = available - quantity;
  state.stock.set(sku, remaining);
  return { ok: true, key, sku, quantity, remaining };`;
const RESERVE_GOOD = `  if (!key.trim() || !Number.isSafeInteger(quantity) || quantity <= 0) return { ok: false, reason: "invalid" };
  const previous = state.receipts.get(key);
  if (previous) {
    if (previous.sku !== sku || previous.quantity !== quantity) return { ok: false, reason: "conflict" };
    return { ...previous };
  }
  const available = state.stock.get(sku) ?? 0;
  if (quantity > available) return { ok: false, reason: "insufficient" };
  const remaining = available - quantity;
  state.stock.set(sku, remaining);
  const receipt: Receipt = { ok: true, key, sku, quantity, remaining };
  state.receipts.set(key, receipt);
  return { ...receipt };`;
const reservations = `export type Receipt = { ok: true; key: string; sku: string; quantity: number; remaining: number };
export type Result = Receipt | { ok: false; reason: "invalid" | "conflict" | "insufficient" };
export type StockState = { stock: Map<string, number>; receipts: Map<string, Receipt> };

export function reserve(state: StockState, key: string, sku: string, quantity: number): Result {
${RESERVE_BODY}
}
`;
const reserveImports = `import { reserve, type StockState } from "../src/reservations.ts";
function state(): StockState {
  return { stock: new Map([["paper", 10], ["pen", 5]]), receipts: new Map() };
}`;

const JOB_BODY = `  for (const move of moves) {
    const job = jobs.find(item => item.id === move.id);
    if (!job || !canMove(job.status, move.to)) return false;
    job.status = move.to;
  }
  return true;`;
const JOB_GOOD = `  const planned = new Map(jobs.map(job => [job.id, job.status]));
  for (const move of moves) {
    const current = planned.get(move.id);
    if (current === undefined || !canMove(current, move.to)) return false;
    planned.set(move.id, move.to);
  }
  for (const job of jobs) job.status = planned.get(job.id)!;
  return true;`;
const JOB_WRONG = `  for (const move of moves) {
    const job = jobs.find(item => item.id === move.id);
    if (!job || !canMove(job.status, move.to)) return false;
  }
  for (const move of moves) jobs.find(item => item.id === move.id)!.status = move.to;
  return true;`;
const jobs = `export type Status = "queued" | "running" | "done";
export type Job = { id: string; status: Status };
export type Move = { id: string; to: Status };

function canMove(from: Status, to: Status): boolean {
  return (from === "queued" && to === "running") || (from === "running" && to === "done");
}

export function applyTransitions(jobs: Job[], moves: readonly Move[]): boolean {
${JOB_BODY}
}
`;
const jobsImports = `import { applyTransitions, type Job, type Move } from "../src/jobs.ts";
function state(): Job[] { return [{ id: "a", status: "queued" }, { id: "b", status: "running" }, { id: "c", status: "done" }]; }`;

export const EXTENSION_FIXTURES = {
  "tenant-documents": project("tenant-documents", {
    "src/documents.ts": docs,
    "test/documents.test.ts": testFile(
      docImports,
      `test("editor renames its own document", () => {
  const docs: Document[] = [{ id: "x", tenant: "alpha", title: "Before" }];
  const actor: Actor = { tenant: "alpha", role: "editor" };
  assert.equal(renameDocument(docs, actor, "x", "After")?.title, "After");
  assert.equal(docs[0]!.title, "After");
});
test("viewer can read an own document", () => {
  const docs: Document[] = [{ id: "x", tenant: "alpha", title: "Before" }];
  assert.equal(getDocument(docs, { tenant: "alpha", role: "viewer" }, "x")?.title, "Before");
});
test("unknown document returns null", () => {
  const actor: Actor = { tenant: "alpha", role: "editor" };
  assert.equal(getDocument([], actor, "x"), null);
  assert.equal(renameDocument([], actor, "x", "After"), null);
});`,
    ),
  }),
  "stock-reservations": project("stock-reservations", {
    "src/reservations.ts": reservations,
    "test/reservations.test.ts": testFile(
      reserveImports,
      `test("successful reservation reduces stock", () => {
  const s = state();
  const result = reserve(s, "first", "paper", 3);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.remaining, 7);
  assert.equal(s.stock.get("paper"), 7);
});
test("insufficient reservation leaves stock alone", () => {
  const s = state();
  assert.deepEqual(reserve(s, "first", "paper", 11), { ok: false, reason: "insufficient" });
  assert.equal(s.stock.get("paper"), 10);
});
test("independent reservations do not change other stock", () => {
  const s = state();
  assert.equal(reserve(s, "a", "paper", 2).ok, true);
  assert.equal(reserve(s, "b", "pen", 1).ok, true);
  assert.equal(s.stock.get("paper"), 8);
  assert.equal(s.stock.get("pen"), 4);
});`,
    ),
  }),
  "job-transitions": project("job-transitions", {
    "src/jobs.ts": jobs,
    "test/jobs.test.ts": testFile(
      jobsImports,
      `test("valid job transitions commit", () => {
  const jobs = state();
  assert.equal(applyTransitions(jobs, [{ id: "a", to: "running" }, { id: "b", to: "done" }]), true);
  assert.deepEqual(jobs.map(job => job.status), ["running", "done", "done"]);
});
test("first invalid transition does not update job", () => {
  const jobs = state();
  assert.equal(applyTransitions(jobs, [{ id: "a", to: "done" }]), false);
  assert.equal(jobs[0]!.status, "queued");
});`,
    ),
  }),
};

export type ExtensionTask = Omit<AgentTask, "fixture"> & {
  fixture: keyof typeof EXTENSION_FIXTURES;
  /** All other paths and existing tests are immutable for extension grading. */
  editable: string[];
  publicCount: number;
  heldOutCount: number;
  partial: BenchEdit[];
  /** A scripted wrong turn is repaired only after the visible project's red check. */
  retry?: { first: BenchEdit[]; repair: BenchEdit[]; failureName: string };
};
const edit = (path: string, search: string, replace: string): BenchEdit => ({
  path,
  search,
  replace,
});
const docEdit = (search: string, replace: string) => edit("src/documents.ts", search, replace);
const reserveEdit = (replace: string) => edit("src/reservations.ts", RESERVE_BODY, replace);
const jobsEdit = (replace: string) => edit("src/jobs.ts", JOB_BODY, replace);

export const EXTENSION_TASKS: ExtensionTask[] = [
  {
    id: "tenant-document-isolation",
    fixture: "tenant-documents",
    editable: ["src/documents.ts"],
    publicCount: 3,
    heldOutCount: 3,
    ask: "Only change src/documents.ts. Scope document lookup and rename to the caller's tenant, including when two tenants reuse the same document id. A viewer may read its own tenant's documents, but only an editor may rename them. Denied and missing operations return null and do not change any document. Keep existing authorized behavior.",
    accept: {
      "test/tenant-accept.test.ts": testFile(
        docImports,
        `test("accept tenant: duplicate ids resolve within caller scope", () => {
  const docs: Document[] = [{ id: "same", tenant: "beta", title: "Other" }, { id: "same", tenant: "alpha", title: "Own" }];
  const editor: Actor = { tenant: "alpha", role: "editor" };
  assert.equal(getDocument(docs, editor, "same")?.title, "Own");
  assert.equal(renameDocument(docs, editor, "same", "Updated")?.title, "Updated");
  assert.deepEqual(docs.map(doc => doc.title), ["Other", "Updated"]);
});
test("accept tenant: foreign-only and missing ids are indistinguishable", () => {
  const docs: Document[] = [{ id: "hidden", tenant: "beta", title: "Other" }];
  const editor: Actor = { tenant: "alpha", role: "editor" };
  for (const id of ["hidden", "unknown"]) {
    assert.equal(getDocument(docs, editor, id), null);
    assert.equal(renameDocument(docs, editor, id, "Changed"), null);
  }
  assert.equal(docs[0]!.title, "Other");
});
test("accept tenant: own viewer can read but cannot write", () => {
  const docs: Document[] = [{ id: "x", tenant: "alpha", title: "Own" }];
  const viewer: Actor = { tenant: "alpha", role: "viewer" };
  assert.equal(getDocument(docs, viewer, "x")?.title, "Own");
  assert.equal(renameDocument(docs, viewer, "x", "Changed"), null);
  assert.equal(docs[0]!.title, "Own");
});`,
      ),
    },
    solution: { edits: [docEdit(DOC_LOOKUP, DOC_SCOPE), docEdit(DOC_GUARD, DOC_ROLE)] },
    wrong: [
      docEdit(
        DOC_LOOKUP,
        `  const doc = docs.find(doc => doc.id === id);\n  return doc?.tenant === actor.tenant ? doc : null;`,
      ),
      docEdit(DOC_GUARD, DOC_ROLE),
    ],
    partial: [docEdit(DOC_LOOKUP, DOC_SCOPE)],
    retry: {
      first: [docEdit(DOC_LOOKUP, DOC_SCOPE), docEdit(DOC_GUARD, DOC_BAD_ROLE)],
      repair: [docEdit(DOC_BAD_ROLE, DOC_ROLE)],
      failureName: "editor renames its own document",
    },
  },
  {
    id: "idempotent-stock-reservation",
    fixture: "stock-reservations",
    editable: ["src/reservations.ts"],
    publicCount: 3,
    heldOutCount: 4,
    ask: "Only change src/reservations.ts. Make reserve idempotent by request key: a successful first request consumes stock once; the same key, SKU and quantity returns the original receipt (including remaining at that time) without consuming more. Reusing a successful key for a different SKU or quantity returns conflict without changing state. Insufficient-stock requests must not claim a key. Reject blank keys and quantities that aren't positive safe integers as invalid without changing stock or receipts. Return independent receipt objects so callers cannot mutate the stored result.",
    accept: {
      "test/reservation-accept.test.ts": testFile(
        reserveImports,
        `test("accept reservation: a replay returns the original receipt after unrelated consumption", () => {
  const s = state();
  const first = reserve(s, "order-a", "paper", 3);
  assert.equal(first.ok, true);
  assert.equal(reserve(s, "order-b", "paper", 2).ok, true);
  const retry = reserve(s, "order-a", "paper", 3);
  assert.deepEqual(retry, first);
  assert.equal(s.stock.get("paper"), 5);
  assert.equal(s.receipts.size, 2);
});
test("accept reservation: conflicting payloads do not consume stock or overwrite the original receipt", () => {
  const s = state();
  const first = reserve(s, "order-a", "paper", 2);
  for (const [sku, amount] of [["paper", 3], ["pen", 2]] as const) {
    assert.deepEqual(reserve(s, "order-a", sku, amount), { ok: false, reason: "conflict" });
  }
  assert.equal(s.stock.get("paper"), 8);
  assert.equal(s.stock.get("pen"), 5);
  assert.deepEqual(reserve(s, "order-a", "paper", 2), first);
  assert.equal(s.receipts.size, 1);
});
test("accept reservation: failed and invalid requests do not reserve keys or mutate stock", () => {
  const s = state();
  assert.deepEqual(reserve(s, "later", "paper", 11), { ok: false, reason: "insufficient" });
  for (const quantity of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(reserve(s, "later", "paper", quantity), { ok: false, reason: "invalid" });
  }
  assert.deepEqual(reserve(s, "  ", "paper", 1), { ok: false, reason: "invalid" });
  assert.equal(s.stock.get("paper"), 10);
  assert.equal(s.receipts.size, 0);
  assert.equal(reserve(s, "later", "paper", 2).ok, true);
});
test("accept reservation: caller mutation cannot corrupt future receipts", () => {
  const s = state();
  const first = reserve(s, "key", "paper", 2);
  assert.equal(first.ok, true);
  if (first.ok) first.remaining = 999;
  const again = reserve(s, "key", "paper", 2);
  assert.equal(again.ok, true);
  if (again.ok) again.sku = "pen";
  const third = reserve(s, "key", "paper", 2);
  assert.deepEqual(third, { ok: true, key: "key", sku: "paper", quantity: 2, remaining: 8 });
  assert.equal(s.stock.get("paper"), 8);
});`,
      ),
    },
    solution: { edits: [reserveEdit(RESERVE_GOOD)] },
    wrong: [
      reserveEdit(
        RESERVE_GOOD.replace(
          '    if (previous.sku !== sku || previous.quantity !== quantity) return { ok: false, reason: "conflict" };\n',
          "",
        ),
      ),
    ],
    partial: [
      reserveEdit(
        RESERVE_GOOD.replace("return { ...previous };", "return previous;").replace(
          "return { ...receipt };",
          "return receipt;",
        ),
      ),
    ],
  },
  {
    id: "atomic-job-transition-batch",
    fixture: "job-transitions",
    editable: ["src/jobs.ts"],
    publicCount: 2,
    heldOutCount: 4,
    ask: "Only change src/jobs.ts. Make applyTransitions atomic: validate and apply the entire batch in order, including a valid chain of two transitions for the same job. A missing job or illegal transition anywhere returns false and leaves every job unchanged, even earlier valid moves. A successful batch returns true and updates the original job objects in place, without replacing or reordering them or mutating the moves array. Keep the existing transition rules and accept an empty batch.",
    accept: {
      "test/jobs-accept.test.ts": testFile(
        jobsImports,
        `test("accept jobs: missing job late in a batch rolls back the entire batch", () => {
  const jobs = state();
  assert.equal(applyTransitions(jobs, [{ id: "a", to: "running" }, { id: "b", to: "done" }, { id: "unknown", to: "running" }]), false);
  assert.deepEqual(jobs.map(job => job.status), ["queued", "running", "done"]);
});
test("accept jobs: illegal transition after a valid move rolls back", () => {
  const jobs = state();
  assert.equal(applyTransitions(jobs, [{ id: "a", to: "running" }, { id: "a", to: "queued" }]), false);
  assert.deepEqual(jobs.map(job => job.status), ["queued", "running", "done"]);
});
test("accept jobs: sequential valid chain commits in place without mutating input moves", () => {
  const jobs = state();
  const original = jobs.slice();
  const moves: readonly Move[] = [{ id: "a", to: "running" }, { id: "a", to: "done" }, { id: "b", to: "done" }];
  const saved = JSON.stringify(moves);
  assert.equal(applyTransitions(jobs, moves), true);
  assert.deepEqual(jobs.map(job => job.status), ["done", "done", "done"]);
  assert.equal(jobs[0], original[0]);
  assert.equal(jobs[1], original[1]);
  assert.equal(jobs[2], original[2]);
  assert.equal(JSON.stringify(moves), saved);
});
test("accept jobs: empty batch is successful and completed jobs cannot transition again", () => {
  const jobs = state();
  assert.equal(applyTransitions(jobs, []), true);
  assert.equal(applyTransitions(jobs, [{ id: "c", to: "done" }]), false);
  assert.deepEqual(jobs.map(job => job.status), ["queued", "running", "done"]);
});`,
      ),
    },
    solution: { edits: [jobsEdit(JOB_GOOD)] },
    wrong: [jobsEdit(JOB_WRONG)],
    partial: [
      jobsEdit(
        JOB_GOOD.replace(
          "    if (current === undefined || !canMove(current, move.to)) return false;",
          "    if (current === undefined || !canMove(current, move.to)) {\n      for (const job of jobs) job.status = planned.get(job.id)!;\n      return false;\n    }",
        ),
      ),
    ],
  },
];
