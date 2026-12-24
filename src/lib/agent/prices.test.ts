import assert from "node:assert/strict";
import { test } from "node:test";
import { listPrice } from "./prices.ts";

const MILLION = 1_000_000;
const close = (actual: number | null, expected: number) =>
  assert.ok(actual !== null && Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test("what was read from the cache costs less, and what was put there more", () => {
  const usage = { input: MILLION, output: 100_000, cached: 500_000, written: 100_000 };
  close(listPrice("claude-opus-5-5", usage), 1.6 + 0.1 + 0.5 + 2);
  // xAI does not charge for putting it there.
  close(listPrice("grok-4.5", usage), 1 + 0.15 + 0.6);
  close(listPrice("grok-4.5", { input: MILLION, output: 0 }), 2);
});

test("a price that changes with the hour or the year is taken for the moment of the call", () => {
  const usage = { input: MILLION, output: MILLION };
  const deepseek = (at: string) => listPrice("deepseek-flash", usage, new Date(at));
  // A Wednesday: busy from 01 to 04 and from 06 to 10, in UTC.
  close(deepseek("2026-12-23T00:59:59Z"), 0.75);
  close(deepseek("2026-12-23T01:00:00Z"), 1.5);
  close(deepseek("2026-12-23T04:00:00Z"), 0.75);
  close(deepseek("2026-12-23T09:59:59Z"), 1.5);
  close(deepseek("2026-12-23T10:00:00Z"), 0.75);
  close(deepseek("2026-12-26T02:00:00Z"), 0.75);
  const gemini = (at: string) => listPrice("gemini-3.8-flash", usage, new Date(at));
  close(gemini("2026-12-31T23:59:59Z"), 4.5);
  close(gemini("2027-01-01T00:00:00Z"), 9);
});

test("a model that is not listed has no price, rather than a wrong one", () => {
  for (const model of ["llama3.1", "gpt-6-sol-mini", "constructor", ""])
    assert.equal(listPrice(model, { input: MILLION, output: 0 }), null, model);
});
