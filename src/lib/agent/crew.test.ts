import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addWorker,
  availableSeats,
  canConfirm,
  modelSeats,
  offeredSeats,
  proposeReviewer,
  proposeWorkers,
  reviewerSeat,
  selectedSeats,
  toggleWorkerRole,
} from "./crew.ts";
import type { PlanEntry } from "../workspace/types.ts";

const plan = (content: string): PlanEntry => ({ id: content, content, status: "pending" });

const twoKeys = {
  keys: {
    grok: { set: false },
    openai: { set: true },
    anthropic: { set: true },
    gemini: { set: false },
    deepseek: { set: false },
  },
  acp: true,
};

test("availableSeats marks BYOK and ACP readiness", () => {
  const seats = availableSeats(twoKeys);
  assert.equal(seats.find((s) => s.id === "openai")?.ready, true);
  assert.equal(seats.find((s) => s.id === "gemini")?.ready, false);
  assert.equal(seats.find((s) => s.id === "builtin:claude-code")?.ready, true);
  assert.equal(seats.filter((s) => s.label === "Grok").length, 1);
});

test("proposeWorkers assigns Build then Review across Claude and GPT", () => {
  const seats = selectedSeats(availableSeats(twoKeys), ["anthropic", "openai"]);
  const workers = proposeWorkers(
    [plan("Fix src/store.ts listTasks"), plan("Fix src/index.ts bootstrap")],
    ["src/store.ts", "src/index.ts"],
    seats,
  );
  assert.ok(workers.length >= 2);
  assert.equal(
    workers.some((w) => (w.role ?? "build") === "build"),
    true,
  );
  assert.equal(
    workers.some((w) => w.role === "review"),
    true,
  );
  assert.equal(canConfirm(workers), true);
});

test("one file plan with two seats is Build + Review", () => {
  const seats = selectedSeats(availableSeats(twoKeys), ["anthropic", "openai"]);
  const workers = proposeWorkers([plan("Fix src/store.ts listTasks")], ["src/store.ts"], seats);
  assert.equal(workers.length, 2);
  assert.equal(workers[0]?.role ?? "build", "build");
  assert.equal(workers[1]?.role, "review");
});

test("toggleWorkerRole flips Build and Review", () => {
  const seats = selectedSeats(availableSeats(twoKeys), ["anthropic"]);
  const workers = addWorker([], seats, ["src/store.ts", "src/index.ts"], [plan("Do the work")]);
  const next = toggleWorkerRole(workers, 0, seats);
  assert.equal(next[0]?.role, "review");
});

test("proposeReviewer picks a different seat when it can", () => {
  const seats = selectedSeats(availableSeats(twoKeys), ["anthropic", "openai"]);
  const [reviewer] = proposeReviewer(["src/store.ts"], seats, "anthropic");
  assert.equal(reviewer?.role, "review");
  assert.equal(reviewer?.source, "openai");
});

test("Grok Build appears as a crew seat alongside the other ACP agents", () => {
  const seats = availableSeats(twoKeys);
  const grokBuild = seats.find((s) => s.id === "builtin:grok-build");
  assert.equal(grokBuild?.kind, "acp");
  assert.equal(grokBuild?.label, "Grok Build");
  assert.equal(grokBuild?.ready, true);
  // The hosted xAI model seat is labelled "Grok" — the agent seat must not
  // collide with it or be mistaken for it.
  assert.equal(seats.filter((s) => s.label === "Grok").length, 1);
  assert.equal(seats.filter((s) => s.kind === "acp").length, 4);
});

const twoFiles = [plan("Fix src/store.ts listTasks"), plan("Fix src/index.ts bootstrap")];
const known = ["src/store.ts", "src/index.ts"];
const sources = (workers: { source?: string }[]) => workers.map((w) => w.source);

test("until a crew is chosen, the model picked beside the box builds and reviews", () => {
  const seats = availableSeats(twoKeys);
  for (const chosen of [[], ["hosted"]]) {
    // "hosted" is Grok, and this account has no Grok key.
    const crew = selectedSeats(seats, chosen, "anthropic");
    assert.deepEqual(sources(proposeWorkers(twoFiles, known, crew)), ["anthropic", "anthropic"]);
    assert.deepEqual(sources(proposeReviewer(known, crew, "anthropic")), ["anthropic"]);
  }
  const custom = { ...twoKeys, custom: { base: "https://llm.example/v1", model: "qwen" } };
  const own = selectedSeats(availableSeats(custom), [], "custom");
  assert.deepEqual(sources(proposeWorkers(twoFiles, known, own)), ["custom", "custom"]);
});

test("a chosen crew stays the crew, whatever model is picked", () => {
  const seats = availableSeats(twoKeys);
  assert.deepEqual(
    selectedSeats(seats, ["openai"], "anthropic").map((s) => s.id),
    ["openai"],
  );
  // An agent that is no model does not build a plan here, so the picked model still does.
  assert.deepEqual(
    selectedSeats(seats, ["builtin:claude-code"], "anthropic").map((s) => s.id),
    ["anthropic", "builtin:claude-code"],
  );
});

test("nobody works where no key answers, and nobody is added to a model on this computer", () => {
  const none = {
    ...twoKeys,
    keys: { ...twoKeys.keys, openai: { set: false }, anthropic: { set: false } },
  };
  assert.deepEqual(selectedSeats(availableSeats(none), [], "hosted"), []);
  assert.deepEqual(proposeReviewer(known, selectedSeats(availableSeats(none), [], "hosted")), []);
  assert.deepEqual(selectedSeats(availableSeats(twoKeys), ["anthropic", "openai"], "local"), []);
});

test("a recorded run has one seat, with its own name, whatever keys there are", () => {
  for (const account of [null, twoKeys]) {
    const ready = availableSeats(account, true).filter((s) => s.kind === "model" && s.ready);
    assert.deepEqual(
      ready.map((s) => [s.source, s.label]),
      [["hosted", "Recorded demo"]],
    );
  }
});

test("a Grok key is one model: offered once, and no second pair of eyes for itself", () => {
  const grok = { ...twoKeys, keys: { ...twoKeys.keys, grok: { set: true } } };
  const seats = availableSeats(grok);
  assert.deepEqual(
    modelSeats(offeredSeats(seats, [])).map((s) => s.id),
    ["hosted", "openai", "anthropic"],
  );
  // A crew or a saved team that names it by the older name still finds it.
  assert.ok(offeredSeats(seats, ["grok"]).some((s) => s.source === "grok"));
  const crew = selectedSeats(seats, [], "grok");
  assert.deepEqual(
    crew.map((s) => s.id),
    ["hosted"],
  );
  assert.equal(reviewerSeat(crew, "grok"), undefined);
  assert.equal(reviewerSeat(selectedSeats(seats, ["hosted", "openai"]), "grok")?.id, "openai");
});
