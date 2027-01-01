import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "rolldown";
import { journaledHost, sameMemory, type StepJournal } from "./journal.ts";
import type { LoopHost, runLoop } from "./loop.ts";
import type { AgentResult } from "./types.ts";
import { FIXTURES } from "../bench/cases.ts";
import { runProjectScript } from "../bench/agent/grade.ts";
import { scriptedModel } from "../bench/agent/scripted.ts";
import { AGENT_TASKS } from "../bench/agent/tasks.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));

/** The loop uses the app's `@/` paths, which only a bundler resolves. */
async function load(): Promise<typeof runLoop> {
  const cache = join(root, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "journal-test-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  await build({
    input: { loop: join(dirname(fileURLToPath(import.meta.url)), "loop.ts") },
    platform: "node",
    cwd: root,
    external: ["typescript"],
    output: { dir, format: "esm", entryFileNames: "[name].mjs" },
    logLevel: "silent",
  });
  return (await import(pathToFileURL(join(dir, "loop.mjs")).href)).runLoop;
}
const loop = await load();

/** A database that outlives the servers: values go through JSON, as they do when saved. */
function store() {
  const rows = new Map<string, string>();
  const journal = (): StepJournal => ({
    saved: new Map([...rows].map(([step, text]) => [step, JSON.parse(text) as unknown])),
    save: async (step, result) => {
      assert(!rows.has(step), `${step} was saved twice`);
      rows.set(step, JSON.stringify(result));
    },
  });
  return { rows, journal };
}

class ServerGone extends Error {}

/**
 * Runs one benchmark task's build turn on as many servers as it takes. Each server is
 * killed when it makes its `endsAt`-th call to the outside, before that call answers.
 */
async function finish(id: string, endsAt: number) {
  const task = AGENT_TASKS.find((item) => item.id === id)!;
  const files = Object.entries(FIXTURES[task.fixture]).map(([path, content]) => ({
    path,
    content,
  }));
  const model = scriptedModel(id);
  const { rows, journal } = store();
  const calls = { model: 0, script: 0 };
  let servers = 0;
  for (;;) {
    servers += 1;
    assert(servers < 30, "The job never finished");
    let left = endsAt;
    const outside = async <T>(kind: keyof typeof calls, run: () => Promise<T>) => {
      if (--left <= 0) {
        gone.abort();
        throw new ServerGone();
      }
      calls[kind] += 1;
      return run();
    };
    const gone = new AbortController();
    const host: LoopHost = {
      complete: () => assert.fail("not used"),
      completeStreaming: (cfg, messages, useTools, _onText, signal, tools) =>
        outside("model", () => model(cfg, messages, useTools, signal, tools)),
      runScript: (_owner, now, script) =>
        outside("script", () => runProjectScript(root, now, script)),
    };
    const result: AgentResult = await loop(
      {
        mode: "composer",
        phase: "build",
        approvedPlan: [{ content: "Make the change", status: "pending" }] as never,
        instruction: task.ask,
        history: [],
        files,
        unattended: true,
      },
      { provider: "replay", apiKey: "", userId: "u" },
      () => undefined,
      gone.signal,
      journaledHost(host, journal()),
    );
    if (gone.signal.aborted) continue;
    assert(result.ok, "error" in result ? result.error : "");
    const edits = result.edits.map(({ path, newText, deleted }) => ({ path, newText, deleted }));
    return { edits, text: result.text, calls, servers, steps: [...rows.keys()].sort() };
  }
}

for (const id of ["title-length", "remove-legacy", "dedupe-tags"])
  test(`${id}: ends the same however often its server is lost, and pays for no step twice`, async () => {
    const whole = await finish(id, Infinity);
    assert.equal(whole.servers, 1);
    assert(whole.edits.length > 0);
    // Every server gets one step further at worst.
    const outside = whole.calls.model + whole.calls.script;
    assert(outside >= 2, "Nothing to interrupt");
    for (let endsAt = 2; endsAt <= outside; endsAt++) {
      const broken = await finish(id, endsAt);
      assert(broken.servers > 1);
      assert.deepEqual({ ...broken, servers: 1 }, whole);
    }
  });

function fakeHost(log: string[]): LoopHost {
  return {
    complete: () => assert.fail("not used"),
    completeStreaming: async (_cfg, _messages, _tools, onText) => {
      log.push("model");
      onText("hel");
      onText("lo");
      return { content: "hello" };
    },
    webFetch: async (url) => {
      log.push(url);
      return `page ${url}`;
    },
    mcp: async () => {
      log.push("tools");
      return {
        note: "Tools: search",
        call: async (_server, tool, args) => {
          log.push(`${tool} ${args}`);
          return { text: `found ${args}` };
        },
      };
    },
  };
}
const cfg = { provider: "replay", apiKey: "" } as const;
const hosts = new Set<string>();

test("reads are played back by what they asked, whatever order they finished in", async () => {
  const { journal } = store();
  const log: string[] = [];
  const first = journaledHost(fakeHost(log), journal());
  await Promise.all(["a", "b", "a"].map((url) => first.webFetch!(url, hosts)));
  const tools = await first.mcp!("u", {});
  await tools.call!("s", "search", "1");
  assert.deepEqual(log.splice(0), ["a", "b", "a", "tools", "search 1"]);

  const second = journaledHost(fakeHost(log), journal());
  assert.deepEqual(await Promise.all(["b", "a", "a"].map((url) => second.webFetch!(url, hosts))), [
    "page b",
    "page a",
    "page a",
  ]);
  const again = await second.mcp!("u", {});
  assert.equal(again.note, "Tools: search");
  assert.deepEqual(await again.call!("s", "search", "1"), { text: "found 1" });
  assert.deepEqual(log, [], "A finished read was asked again");
  // The tool servers are reached once the run needs something new from them.
  assert.deepEqual(await again.call!("s", "search", "2"), { text: "found 2" });
  assert.deepEqual(log, ["tools", "search 2"]);
});

test("a played-back reply is shown once, and time counts again from the first new one", async () => {
  const { journal } = store();
  const log: string[] = [];
  const first = journaledHost(fakeHost(log), journal());
  assert.equal(first.replaying!(), false);
  await first.completeStreaming(cfg, [], true, () => undefined);
  await first.webFetch!("never asked again", hosts);

  const second = journaledHost(fakeHost(log), journal());
  const shown: string[] = [];
  assert.equal(second.replaying!(), true);
  await second.completeStreaming(cfg, [], true, (text) => shown.push(text));
  assert.deepEqual(shown, ["hello"]);
  assert.equal(second.replaying!(), true);
  await second.completeStreaming(cfg, [], true, (text) => shown.push(text));
  assert.deepEqual(shown, ["hello", "hel", "lo"]);
  assert.equal(second.replaying!(), false);
  assert.deepEqual(log, ["model", "never asked again", "model"]);
});

test("a step that could not be saved stops the run, and a failed call is not saved", async () => {
  const lost = journaledHost(fakeHost([]), {
    saved: new Map(),
    save: async () => {
      throw new Error("not ours");
    },
  });
  await assert.rejects(
    lost.completeStreaming(cfg, [], true, () => undefined),
    /not ours/,
  );
  const { rows, journal } = store();
  const failing = journaledHost(
    { ...fakeHost([]), completeStreaming: () => Promise.reject(new Error("cut off")) },
    journal(),
  );
  await assert.rejects(
    failing.completeStreaming(cfg, [], true, () => undefined),
    /cut off/,
  );
  assert.equal(rows.size, 0);
});

test("the memory receipt holds only while every server saw the same notes", async () => {
  const { journal } = store();
  assert.equal(await sameMemory(journal(), { revision: 1 }), true);
  assert.equal(await sameMemory(journal(), { revision: 1 }), true);
  assert.equal(await sameMemory(journal(), { revision: 2 }), false);
  assert.equal(await sameMemory(journal(), undefined), false);
  assert.equal(journaledHost(fakeHost([]), journal()).replaying!(), false);
});

test("the baseline journal identity is distinct from an ordinary no-edit run and includes the exact applied snapshot", async () => {
  const { journal } = store();
  const seen: string[] = [];
  const host = () => ({
    ...fakeHost([]),
    runScript: async (...args: Parameters<NonNullable<LoopHost["runScript"]>>) => {
      seen.push(`${args[8] ?? "ordinary"}:${args[1].a}`);
      return { text: seen.at(-1)!, ran: true, passed: false };
    },
  });
  const first = journaledHost(host(), journal());
  const run = (h: LoopHost, files: Record<string, string>, purpose?: "baseline") =>
    h.runScript!("u", files, "test", undefined, undefined, undefined, "p", [], purpose);
  await run(first, { a: "first", b: "same" });
  await run(first, { a: "first", b: "same" }, "baseline");
  assert.deepEqual(seen, ["ordinary:first", "baseline:first"]);
  const second = journaledHost(host(), journal());
  assert.equal((await run(second, { b: "same", a: "first" }, "baseline")).text, "baseline:first");
  assert.equal((await run(second, { a: "second", b: "same" }, "baseline")).text, "baseline:second");
  assert.deepEqual(seen, ["ordinary:first", "baseline:first", "baseline:second"]);
});
