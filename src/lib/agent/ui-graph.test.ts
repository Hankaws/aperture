import assert from "node:assert/strict";
import { test } from "node:test";
import { quickly } from "../test-helpers.ts";
import {
  collectClassNames,
  collectCssTokens,
  formatUiGraph,
  isUiTask,
  motionLook,
  nearestUiFiles,
} from "./ui-graph.ts";

const files = {
  "preview.html": `<button class="cta">Go</button>`,
  "preview.css": `:root { --accent: #3b9eff; } .cta { color: var(--accent); }`,
  "src/store.ts": "export function listTasks() {}",
  "src/Card.tsx": "export function Card() { return <div className='card' />; }",
};

test("isUiTask matches design language", () => {
  assert.equal(isUiTask("Fix the off-by-one in listTasks"), false);
  assert.equal(isUiTask("Make the Create task button larger"), true);
  assert.equal(isUiTask("Update preview.html header"), true);
});

test("collects repo tokens and classes", () => {
  assert.ok(collectCssTokens(files).includes("--accent"));
  assert.ok(collectCssTokens(files).includes("#3b9eff"));
  assert.ok(collectClassNames(files).includes("cta"));
});

test("a token is a custom property where it is given its value", () => {
  const css =
    ":root { --a: 1; --Big-2 : 2; x--y: 3; ---z: 4; --5: 5; color: var(--b); --c_d\n: 6 }";
  assert.deepEqual(collectCssTokens({ "a.css": css }), ["--a", "--Big-2", "--y", "--z", "--c_d"]);
  const long = ["--a", "-", "a", "--a ", " "].map((piece) => piece.repeat(200_000 / piece.length));
  quickly(() => long.forEach((text) => collectCssTokens({ "a.css": text })));
});

test("nearestUiFiles prefers html and query hits", () => {
  const near = nearestUiFiles(files, "button cta", "preview.html", 3);
  assert.ok(near.includes("preview.html"));
  assert.ok(near.includes("preview.css"));
});

test("formatUiGraph stays empty off UI tasks", () => {
  assert.equal(formatUiGraph(files, "Fix listTasks", "src/store.ts"), "");
});

test("formatUiGraph injects host tokens and nearest files", () => {
  const block = formatUiGraph(files, "Restyle the preview header button", "preview.html");
  assert.match(block, /Host tokens/);
  assert.match(block, /Button TabBar/);
  assert.match(block, /do not invent a palette/);
  assert.match(block, /preview\.html/);
  assert.match(block, /--accent/);
  assert.match(block, /resting view/);
  assert.match(block, /prefers-reduced-motion/);
  assert.match(block, /another product's assets/);
});

test("motion added without a reduced-motion path is named", () => {
  assert.equal(
    motionLook([{ path: "src/store.ts", oldText: "", newText: "transition: none" }]),
    null,
  );
  assert.deepEqual(
    motionLook([
      {
        path: "preview.css",
        oldText: "h1 { color: red; }",
        newText: "h1 { transition: color 200ms; }",
      },
    ]),
    { path: "preview.css", kind: "missing" },
  );
  assert.deepEqual(
    motionLook([
      {
        path: "preview.css",
        oldText: "h1 { color: red; }",
        newText:
          "h1 { transition: color 200ms; } @media (prefers-reduced-motion: reduce) { h1 { transition: none; } }",
      },
    ]),
    { path: "preview.css", kind: "kept" },
  );
});
