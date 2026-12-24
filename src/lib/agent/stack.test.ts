import assert from "node:assert/strict";
import { test } from "node:test";
import { quickly } from "../test-helpers.ts";
import { DEMO_FILES } from "../workspace/demo-repo.ts";
import {
  STACK_END,
  STACK_START,
  applyStackMemory,
  extractStack,
  formatStackBody,
  mergeStackSection,
} from "./stack.ts";

test("extractStack reads harbor-api runtime and layout", () => {
  const stack = extractStack(DEMO_FILES, "harbor-api");
  assert.equal(stack.name, "harbor-api");
  assert.ok(stack.runtime.includes("TypeScript"));
  assert.ok(stack.runtime.includes("Node HTTP"));
  assert.ok(stack.layout.includes("src/"));
  assert.ok(stack.layout.includes("src/store.ts"));
  assert.ok(stack.scripts.includes("start"));
  assert.deepEqual(stack.deps, ["vitest"]);
});

test("mergeStackSection replaces the managed block and keeps user rules", () => {
  const rules = `# Project rules\n\n- Prefer the smallest unique search/replace.\n`;
  const once = mergeStackSection(rules, "- Project: demo");
  assert.match(once, /Prefer the smallest/);
  assert.match(once, new RegExp(STACK_START));
  const twice = mergeStackSection(once, "- Project: demo\n- Runtime: TypeScript");
  assert.equal(twice.split(STACK_START).length, 2);
  assert.match(twice, /Runtime: TypeScript/);
  assert.equal(twice.includes(STACK_END), true);
});

test("a Stack section somebody wrote keeps all but its first line", () => {
  const block = `${STACK_START}\n- Project: demo\n${STACK_END}`;
  const merged = (text: string) => mergeStackSection(text, "- Project: demo");
  assert.equal(
    merged("# Rules\n\n##  Stack \nReact 19  \n- Vite\n\n## Style\n"),
    `# Rules\n\n## Stack\n${block}\n  \n- Vite\n\n## Style\n`,
  );
  assert.equal(merged("## Stacks\n"), `## Stacks\n\n## Stack\n${block}\n`);
  // The end before the start: nothing of ours to replace.
  const turned = `${STACK_END}\n${STACK_START}`;
  assert.equal(merged(turned), turned);
  quickly(() => {
    merged(STACK_START.repeat(10_000) + STACK_END);
    merged(`## Stack\n${" ".repeat(200_000)}x`);
    merged(`## Stack\n${"\n".repeat(200_000)}x`);
  });
});

test("applyStackMemory writes the section into .aperture.md", () => {
  const next = applyStackMemory(DEMO_FILES, "harbor-api");
  const text = next[".aperture.md"] ?? "";
  assert.match(text, /tiny in-memory task HTTP API/);
  assert.match(text, /Runtime: .*TypeScript/);
  assert.match(text, /src\/store\.ts/);
  assert.match(formatStackBody(extractStack(DEMO_FILES)), /Do not invent a palette/);
  const again = applyStackMemory(next, "harbor-api");
  assert.equal(again[".aperture.md"], next[".aperture.md"]);
});
