/**
 * The agent benchmark's tasks: something a person asks for in one of the check
 * benchmark's projects, and tests the agent never sees that say whether it was done.
 *
 * `solution` is one correct change and `wrong` is a believable mistake. A test holds
 * every task to accepting the first and refusing the second, so a task that anything
 * would pass, or that nothing can, is found before an agent is judged by it.
 */
import type { BenchEdit, FIXTURES } from "../cases.ts";

export type AgentTask = {
  id: string;
  fixture: keyof typeof FIXTURES;
  /** What the person typed. */
  ask: string;
  /** Tests added after the agent has finished. Their names must be new to the project. */
  accept: Record<string, string>;
  /** Files that must be gone at the end. */
  removed?: string[];
  solution: { edits: BenchEdit[]; remove?: string[] };
  wrong: BenchEdit[];
};

const vitest = (body: string) => `import { expect, it } from "vitest";\n${body}`;

const HARBOR_REQUEST = `import { handleRequest } from "../src/router.ts";
const call = (method: string, pathname: string, body?: unknown, query = "") =>
  handleRequest({ method, pathname, search: new URLSearchParams(query), body: body === undefined ? "" : JSON.stringify(body) });
`;

const MISSING_TASK = `    const task = getTask(id);
    // Should be 404 when missing — currently returns null with 200.
    return { status: 200, body: task };`;

export const AGENT_TASKS: AgentTask[] = [
  {
    id: "fix-pagination",
    fixture: "harbor-api",
    ask: "Fix the off-by-one in listTasks",
    accept: {
      "tests/accept.test.ts": vitest(`import { listTasks } from "../src/store.ts";
it("accept: pages start at their first task and do not overlap", () => {
  expect(listTasks(0, 2).map((t) => t.id)).toEqual(["tsk_100", "tsk_101"]);
  expect(listTasks(1, 2).map((t) => t.id)).toEqual(["tsk_102"]);
  expect(listTasks(0, 20)).toHaveLength(3);
});
`),
    },
    solution: {
      edits: [
        {
          path: "src/store.ts",
          search: `  // Off-by-one: skips the first item on every page.
  return tasks.slice(start + 1, start + pageSize + 1);`,
          replace: "  return tasks.slice(start, start + pageSize);",
        },
      ],
    },
    wrong: [
      {
        path: "src/store.ts",
        search: "return tasks.slice(start + 1, start + pageSize + 1);",
        replace: "return tasks.slice(start, start + pageSize + 1);",
      },
    ],
  },
  {
    id: "missing-task-404",
    fixture: "harbor-api",
    ask: "Return 404 from getTask when the id is missing",
    accept: {
      "tests/accept.test.ts": vitest(`${HARBOR_REQUEST}
it("accept: an unknown task is a 404 and a known one is not", async () => {
  const missing = await call("GET", "/tasks/nope");
  expect(missing.status).toBe(404);
  expect(missing.body).toMatchObject({ error: "not_found" });
  expect((await call("GET", "/tasks/tsk_101")).status).toBe(200);
});
`),
    },
    solution: {
      edits: [
        {
          path: "src/routes/tasks.ts",
          search: MISSING_TASK,
          replace: `    const task = getTask(id);
    if (!task) throw new HttpError(404, "not_found", \`Task \${id} does not exist\`);
    return { status: 200, body: task };`,
        },
      ],
    },
    wrong: [
      {
        path: "src/routes/tasks.ts",
        search: MISSING_TASK,
        replace: `    const task = getTask(id);
    return { status: task ? 200 : 400, body: task ?? { error: "not_found" } };`,
      },
    ],
  },
  {
    id: "title-length",
    fixture: "harbor-api",
    ask: "Reject titles longer than 80 characters",
    accept: {
      "tests/accept.test.ts": vitest(`${HARBOR_REQUEST}
it("accept: 80 characters are allowed and 81 are not", async () => {
  expect((await call("POST", "/tasks", { title: "x".repeat(80) })).status).toBe(201);
  const long = await call("POST", "/tasks", { title: "x".repeat(81) });
  expect(long.status).toBe(400);
  expect(long.body).toMatchObject({ error: "invalid_title" });
});
`),
    },
    solution: {
      edits: [
        {
          path: "src/lib/validate.ts",
          search: `  // Missing: reject titles longer than 80 characters.
  return value.trim();`,
          replace: `  const title = value.trim();
  if (title.length > 80) {
    throw new HttpError(400, "invalid_title", "title must be 80 characters or fewer");
  }
  return title;`,
        },
      ],
    },
    wrong: [
      {
        path: "src/lib/validate.ts",
        search: `  // Missing: reject titles longer than 80 characters.
  return value.trim();`,
        replace: "  return value.trim().slice(0, 80);",
      },
    ],
  },
  {
    id: "delete-route",
    fixture: "harbor-api",
    ask: "Add DELETE /tasks/:id. It answers 204 with a null body, and 404 when there is no such task.",
    accept: {
      "tests/accept.test.ts": vitest(`${HARBOR_REQUEST}
it("accept: a deleted task is gone, and deleting it again is a 404", async () => {
  const done = await call("DELETE", "/tasks/tsk_101");
  expect(done.status).toBe(204);
  expect(done.body).toBe(null);
  const health = await call("GET", "/health");
  expect(health.body).toMatchObject({ tasks: 2 });
  expect((await call("DELETE", "/tasks/tsk_101")).status).toBe(404);
  expect((await call("PATCH", "/tasks/tsk_102", { status: "done" })).status).toBe(200);
});
`),
    },
    solution: {
      edits: [
        {
          path: "src/store.ts",
          search: "export function patchTask(",
          replace: `export function deleteTask(id: string): boolean {
  const at = tasks.findIndex((task) => task.id === id);
  if (at < 0) return false;
  tasks.splice(at, 1);
  return true;
}

export function patchTask(`,
        },
        {
          path: "src/routes/tasks.ts",
          search: "import { countTasks, createTask, getTask, listTasks, patchTask }",
          replace: "import { countTasks, createTask, deleteTask, getTask, listTasks, patchTask }",
        },
        {
          path: "src/routes/tasks.ts",
          search: `  throw new HttpError(405, "method_not_allowed"`,
          replace: `  if (req.method === "DELETE") {
    if (!deleteTask(id)) throw new HttpError(404, "not_found", \`Task \${id} does not exist\`);
    return { status: 204, body: null };
  }

  throw new HttpError(405, "method_not_allowed"`,
        },
      ],
    },
    wrong: [
      {
        path: "src/routes/tasks.ts",
        search: `  throw new HttpError(405, "method_not_allowed"`,
        replace: `  if (req.method === "DELETE") return { status: 204, body: null };

  throw new HttpError(405, "method_not_allowed"`,
      },
    ],
  },
  {
    id: "new-helper",
    fixture: "string-kit",
    ask: 'Add src/title-case.ts with an exported titleCase(text) that capitalises each word and lower-cases the rest: "hELLO wORLD" becomes "Hello World".',
    accept: {
      "test/accept.test.ts": `import { test } from "node:test";
import assert from "node:assert/strict";
import { titleCase } from "../src/title-case.ts";

test("accept: titleCase capitalises each word and lower-cases the rest", () => {
  assert.equal(titleCase("hELLO wORLD"), "Hello World");
  assert.equal(titleCase(""), "");
  assert.equal(titleCase("a"), "A");
});
`,
    },
    solution: {
      edits: [
        {
          path: "src/title-case.ts",
          search: "",
          replace: `/** Each word capitalised, the rest lower-case: "hELLO wORLD" → "Hello World". */
export function titleCase(text: string): string {
  return text.toLowerCase().replace(/(^|\\s)\\S/g, (start) => start.toUpperCase());
}
`,
        },
      ],
    },
    wrong: [
      {
        path: "src/title-case.ts",
        search: "",
        replace: `export function titleCase(text: string): string {
  return text.replace(/(^|\\s)\\S/g, (start) => start.toUpperCase());
}
`,
      },
    ],
  },
  {
    id: "optional-argument",
    fixture: "string-kit",
    ask: 'Let slugify take an optional separator, a dash when it is left out: slugify("Hello, World", "_") is "hello_world".',
    accept: {
      "test/accept.test.ts": `import { test } from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../src/slug.ts";

test("accept: slugify joins and trims with the separator it is given", () => {
  assert.equal(slugify("Hello, World", "_"), "hello_world");
  assert.equal(slugify("  Hello, World! ", "_"), "hello_world");
  assert.equal(slugify("Hello, World"), "hello-world");
});
`,
    },
    solution: {
      edits: [
        {
          path: "src/slug.ts",
          search: `export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");`,
          replace: `export function slugify(text: string, separator = "-"): string {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join(separator);`,
        },
      ],
    },
    wrong: [
      {
        path: "src/slug.ts",
        search: `export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")`,
        replace: `export function slugify(text: string, separator = "-"): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, separator)`,
      },
    ],
  },
  {
    id: "clear-cart",
    fixture: "shop-ui",
    ask: "Add a clear action to the cart: it empties the items and drops the coupon.",
    accept: {
      "src/accept.test.ts": vitest(`import { cartReducer } from "./index";
it("accept: clear empties the items and drops the coupon", () => {
  const cart = { items: [{ sku: "a", name: "A", cents: 100, quantity: 2 }], coupon: "SAVE10" };
  expect(cartReducer(cart, { type: "clear" })).toEqual({ items: [], coupon: null });
  expect(cart.items).toHaveLength(1);
});
`),
    },
    solution: {
      edits: [
        {
          path: "src/cart.ts",
          search: `  | { type: "coupon"; code: string | null };`,
          replace: `  | { type: "coupon"; code: string | null }
  | { type: "clear" };`,
        },
        {
          path: "src/cart.ts",
          search: `      return { ...cart, coupon: action.code };`,
          replace: `      return { ...cart, coupon: action.code };
    case "clear":
      return emptyCart;`,
        },
      ],
    },
    wrong: [
      {
        path: "src/cart.ts",
        search: `  | { type: "coupon"; code: string | null };`,
        replace: `  | { type: "coupon"; code: string | null }
  | { type: "clear" };`,
      },
      {
        path: "src/cart.ts",
        search: `      return { ...cart, coupon: action.code };`,
        replace: `      return { ...cart, coupon: action.code };
    case "clear":
      return { ...cart, items: [] };`,
      },
    ],
  },
  {
    id: "rename-function",
    fixture: "shop-ui",
    ask: "Rename formatPrice to formatMoney everywhere, tests included.",
    accept: {
      "src/accept.test.ts": vitest(`import * as shop from "./index";
it("accept: the new name works and the old one is gone", () => {
  expect((shop as Record<string, any>).formatMoney(1999)).toBe("$19.99");
  expect("formatPrice" in shop).toBe(false);
});
`),
    },
    solution: {
      edits: [
        {
          path: "src/format.ts",
          search: "export function formatPrice(",
          replace: "export function formatMoney(",
        },
        {
          path: "src/components/PriceTag.tsx",
          search: `import { formatPrice } from "../index";`,
          replace: `import { formatMoney } from "../index";`,
        },
        {
          path: "src/components/PriceTag.tsx",
          search: "{formatPrice(cents)}",
          replace: "{formatMoney(cents)}",
        },
        {
          path: "src/format.test.ts",
          search: `import { formatPrice } from "./format";

it("formats cents as dollars", () => {
  expect(formatPrice(1999)).toBe("$19.99");
  expect(formatPrice(5)).toBe("$0.05");
  expect(formatPrice(-250)).toBe("-$2.50");`,
          replace: `import { formatMoney } from "./format";

it("formats cents as dollars", () => {
  expect(formatMoney(1999)).toBe("$19.99");
  expect(formatMoney(5)).toBe("$0.05");
  expect(formatMoney(-250)).toBe("-$2.50");`,
        },
      ],
    },
    wrong: [
      {
        path: "src/format.ts",
        search: "export function formatPrice(",
        replace: "export function formatMoney(",
      },
    ],
  },
  {
    id: "move-file",
    fixture: "shop-ui",
    ask: "Move src/format.ts to src/money/format.ts and keep everything working.",
    accept: {
      "src/accept.test.ts": vitest(`import { formatPrice } from "./money/format";
import { formatPrice as fromIndex } from "./index";
it("accept: the moved module is the one the index exports", () => {
  expect(formatPrice(5)).toBe("$0.05");
  expect(fromIndex).toBe(formatPrice);
});
`),
    },
    removed: ["src/format.ts"],
    solution: {
      edits: [
        {
          path: "src/money/format.ts",
          search: "",
          replace: `/** Cents as a price: 1999 → "$19.99". */
export function formatPrice(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return \`\${sign}$\${Math.floor(abs / 100)}.\${String(abs % 100).padStart(2, "0")}\`;
}
`,
        },
        {
          path: "src/index.ts",
          search: `export * from "./format";`,
          replace: `export * from "./money/format";`,
        },
        {
          path: "src/format.test.ts",
          search: `from "./format";`,
          replace: `from "./money/format";`,
        },
      ],
      remove: ["src/format.ts"],
    },
    wrong: [
      {
        path: "src/money/format.ts",
        search: "",
        replace: `export function formatPrice(cents: number): string {
  return \`$\${(cents / 100).toFixed(2)}\`;
}
`,
      },
    ],
  },
  {
    id: "dedupe-tags",
    fixture: "notes-cli",
    ask: "parseNote should keep each tag once, in the order they first appear.",
    accept: {
      "test/accept.test.js": `const { parseNote } = require("../src/parse");
test("accept: a repeated tag is kept once, whatever its case, in first-seen order", () => {
  expect(parseNote("Call #work #Home #WORK now #home").tags).toEqual(["work", "home"]);
  expect(parseNote("Call #work now").text).toBe("Call now");
});
`,
    },
    solution: {
      edits: [
        {
          path: "src/parse.js",
          search: `  return { text: words.join(" "), tags };`,
          replace: `  return { text: words.join(" "), tags: [...new Set(tags)] };`,
        },
      ],
    },
    wrong: [
      {
        path: "src/parse.js",
        search: `    if (word.startsWith("#") && word.length > 1) tags.push(word.slice(1).toLowerCase());`,
        replace: `    if (word.startsWith("#") && word.length > 1 && !tags.includes(word.slice(1)))
      tags.push(word.slice(1).toLowerCase());`,
      },
    ],
  },
  {
    id: "count-tags",
    fixture: "notes-cli",
    ask: "Export tagCounts(notes) from src/notes.js: an object with how many notes carry each tag.",
    accept: {
      "test/accept.test.js": `const { readNotes, tagCounts, withTags } = require("../src/notes");
test("accept: tagCounts counts the notes that carry each tag", () => {
  const notes = readNotes("a #x #y\\nb #x\\nc");
  expect(tagCounts(notes)).toEqual({ x: 2, y: 1 });
  expect(tagCounts([])).toEqual({});
  expect(withTags(notes, ["y"])).toHaveLength(1);
});
`,
    },
    solution: {
      edits: [
        {
          path: "src/notes.js",
          search: "module.exports = { readNotes, withTags };",
          replace: `/** How many notes carry each tag. */
function tagCounts(notes) {
  const counts = {};
  for (const note of notes) for (const tag of note.tags) counts[tag] = (counts[tag] ?? 0) + 1;
  return counts;
}

module.exports = { readNotes, withTags, tagCounts };`,
        },
      ],
    },
    wrong: [
      {
        path: "src/notes.js",
        search: "module.exports = { readNotes, withTags };",
        replace: `function tagCounts(notes) {
  return notes.flatMap((note) => note.tags).length;
}

module.exports = { readNotes, withTags, tagCounts };`,
      },
    ],
  },
  {
    id: "remove-legacy",
    fixture: "notes-cli",
    ask: "We no longer read the old notes format. Remove parseLegacy and its test.",
    accept: {
      "test/accept.test.js": `const parse = require("../src/parse");
test("accept: parseLegacy is gone and parseNote still works", () => {
  expect(parse.parseLegacy).toBe(undefined);
  expect(parse.parseNote("Buy milk #home")).toEqual({ text: "Buy milk", tags: ["home"] });
});
`,
    },
    solution: {
      edits: [
        {
          path: "src/parse.js",
          search: `/** The old format, "text | tag,tag". Kept for notes files written before 1.0. */
function parseLegacy(line) {
  const [text, tagList = ""] = line.split("|");
  return {
    text: text.trim(),
    tags: tagList
      .split(",")
      .map((tag) => tag.trim().toLowerCase())
      .filter(Boolean),
  };
}

module.exports = { parseNote, parseLegacy };`,
          replace: "module.exports = { parseNote };",
        },
        {
          path: "test/notes.test.js",
          search: `const { parseNote, parseLegacy } = require("../src/parse");`,
          replace: `const { parseNote } = require("../src/parse");`,
        },
        {
          path: "test/notes.test.js",
          search: `test("parseLegacy reads the pre-1.0 format", () => {
  expect(parseLegacy("Call Sam | work, Phone")).toEqual({ text: "Call Sam", tags: ["work", "phone"] });
});

`,
          replace: "",
        },
      ],
    },
    wrong: [
      {
        path: "src/parse.js",
        search: "module.exports = { parseNote, parseLegacy };",
        replace: "module.exports = { parseNote };",
      },
    ],
  },
];
