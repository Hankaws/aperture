import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import type { ModelFigures } from "../agent/figures.ts";
import type { AgentInput } from "../agent/types.ts";
import { REDACTED_RULE } from "../agent/unredact.ts";
import { runRemoteAcp } from "./http.ts";

type Body = { method?: string; protocol?: string; params?: Record<string, unknown> } & Record<
  string,
  unknown
>;
type Handler = (body: Body, res: ServerResponse) => void;

const rpc = (result: unknown) => ({ jsonrpc: "2.0", id: 1, result });
const rpcError = (code: number, message: string) => ({
  jsonrpc: "2.0",
  id: 1,
  error: { code, message },
});
const json = (res: ServerResponse, body: unknown, status = 200) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

/** An agent on loopback that starts a session and then does as `prompt` says. */
async function agent(t: TestContext, prompt: Handler, start: Record<string, Handler> = {}) {
  const calls: string[] = [];
  const bodies: Body[] = [];
  const srv = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = JSON.parse(raw) as Body;
      bodies.push(body);
      const what = body.method ?? body.protocol ?? "?";
      calls.push(what);
      if (start[what]) start[what](body, res);
      else if (what === "initialize") json(res, rpc({ protocolVersion: 1 }));
      else if (what === "session/new") json(res, rpc({ sessionId: "s1" }));
      else if (what === "session/cancel") res.writeHead(202).end();
      else prompt(body, res);
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    srv.closeAllConnections();
    srv.close();
  });
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/acp`;
  const events: string[] = [];
  const said: string[] = [];
  const figures: ModelFigures[][] = [];
  /** Resolves once this text or status has come through. */
  const heard = async (text: string) => {
    while (!said.includes(text)) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const run = ({
    files = [{ path: "a.ts", content: "one\ntwo\n" }],
    input,
    ...opts
  }: Pick<Partial<AgentInput>, "files"> & {
    input?: Partial<AgentInput>;
  } & Parameters<typeof runRemoteAcp>[3] = {}) =>
    runRemoteAcp(
      { endpoint: url, token: "secret-token", name: "Helper" },
      { instruction: "Fix it", mode: "composer", history: [], files, ...input },
      (event) => {
        events.push(event.type);
        if (event.type === "text") said.push(event.delta);
        if (event.type === "status") said.push(event.text);
        if (event.type === "figures") figures.push(event.models);
      },
      opts,
    );
  return { calls, bodies, events, said, figures, heard, run };
}

const PROTOCOL = ["initialize", "session/new", "session/prompt"];

test("a streamed run stages the change and sends every file whole", async (t) => {
  const big = "x".repeat(150_000);
  const a = await agent(t, (_, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const update of [
      { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } },
      {
        sessionUpdate: "tool_call",
        toolCallId: "1",
        content: [{ type: "diff", path: "/a.ts", oldText: "two", newText: "2" }],
      },
    ])
      res.write(
        `data: ${JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update } })}\n\n`,
      );
    res.end(`data: ${JSON.stringify({ ...rpc({ stopReason: "end_turn" }), id: 3 })}\n\n`);
  });
  const files = [
    { path: "a.ts", content: "one\ntwo\n" },
    ...Array.from({ length: 99 }, (_, i) => ({ path: `f${i}.ts`, content: i ? "" : big })),
  ];
  const result = await a.run({ files });
  assert(result.ok);
  assert.equal(result.text, "Done.");
  assert.deepEqual(
    result.edits.map((e) => e.newText),
    ["one\n2\n"],
  );
  assert.deepEqual(a.calls, PROTOCOL);
  assert.equal(a.events.at(-1), "done");
  assert.deepEqual(a.bodies[2]?.params?.files, files);
  assert.equal(a.bodies[2]?.params?.sessionId, "s1");
});

test("what an agent says a run cost is passed on, and nothing is made of the rest", async (t) => {
  const a = await agent(t, (_, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const cost of [
      undefined,
      { amount: 0.02, currency: "USD" },
      { amount: 0.045, currency: "USD" },
      { amount: 7, currency: "credits" },
      { amount: "9", currency: "USD" },
    ]) {
      const update = { sessionUpdate: "usage_update", used: 53_000, size: 200_000, cost };
      const params = { sessionId: "s1", update };
      res.write(
        `data: ${JSON.stringify({ jsonrpc: "2.0", method: "session/update", params })}\n\n`,
      );
    }
    res.end(`data: ${JSON.stringify({ ...rpc({ stopReason: "end_turn" }), id: 3 })}\n\n`);
  });
  assert((await a.run()).ok);
  assert.deepEqual(
    a.figures.map((models) => models[0]!.usd),
    [null, 0.02, 0.045],
  );
  assert.deepEqual(a.figures.at(-1), [
    {
      provider: "agent",
      model: "Helper",
      calls: 1,
      retries: 0,
      input: 0,
      cached: 0,
      output: 0,
      unreported: 1,
      usd: 0.045,
    },
  ]);
});

test("an agent's error is a failed run, and the task is not sent again", async (t) => {
  for (const [prompt, said] of [
    [
      (_, res) => json(res, rpcError(-32000, "Out of credit")),
      "Helper stopped with an error: Out of credit",
    ],
    [
      (_, res) => json(res, { error: "Overloaded" }, 503),
      "Helper refused the run (503): Overloaded",
    ],
    [(_, res) => json(res, rpc({ stopReason: "refusal" })), "Helper declined to go on."],
    [
      (_, res) => {
        res.writeHead(200, { "content-type": "application/json", "content-length": "500" });
        res.write("{");
        setTimeout(() => res.destroy(), 20);
      },
      "Helper hung up before its reply was complete.",
    ],
    [
      (_, res) => {
        res.writeHead(200, { "content-type": "text/plain" });
        const more = () => {
          while (!res.destroyed && res.write("x".repeat(100_000)));
        };
        res.on("drain", more);
        more();
      },
      "Helper sent a reply over 8 MB, which was not read.",
    ],
    [
      (_, res) => {
        res.writeHead(302, { location: "http://169.254.169.254/" });
        res.write("never ends");
      },
      "Helper redirected the request, which is not allowed.",
    ],
  ] as Array<[Handler, string]>) {
    const a = await agent(t, prompt);
    assert.deepEqual(await a.run(), { ok: false, error: said });
    assert.deepEqual(a.calls, PROTOCOL, said);
    assert(!a.events.includes("done"));
  }
});

test("a key the agent turns away is sent once, and nothing else follows", async (t) => {
  const a = await agent(t, () => assert.fail(), {
    initialize: (_, res) => json(res, { error: { message: "Bad token" } }, 401),
  });
  assert.deepEqual(await a.run(), { ok: false, error: "Helper refused the run (401): Bad token" });
  assert.deepEqual(a.calls, ["initialize"]);
  const b = await agent(t, () => assert.fail(), {
    "session/new": (_, res) => json(res, rpcError(-32000, "Authentication required")),
  });
  assert.deepEqual(await b.run(), {
    ok: false,
    error: "Helper refused to start: Authentication required",
  });
  assert.deepEqual(b.calls, ["initialize", "session/new"]);
});

test("a run that stopped early keeps its work and says so", async (t) => {
  const a = await agent(t, (_, res) =>
    json(res, {
      ...rpc({ stopReason: "max_tokens" }),
      updates: [{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Half." } }],
    }),
  );
  const result = await a.run();
  assert(result.ok);
  assert.equal(result.text, "Half.\n\nHelper ran out of tokens, so this may be incomplete.");
});

test("a bridge that keeps no sessions still gets the prompt", async (t) => {
  const a = await agent(t, (_, res) => json(res, { text: "Hi" }), {
    "session/new": (_, res) => json(res, rpcError(-32601, "Method not found")),
  });
  const result = await a.run();
  assert(result.ok && result.text === "Hi");
  assert.deepEqual(a.calls, PROTOCOL);
});

test("the older protocol: whole files, a patch, an error, and a web page", async (t) => {
  const old = (reply: Handler) =>
    agent(t, reply, { initialize: (_, res) => json(res, { error: "Unknown request" }, 400) });
  const files = await old((_, res) =>
    json(res, {
      text: "Rewrote it.",
      edits: [
        { path: "a.ts", newText: "1\n2\n" },
        { path: "../b.ts", newText: "no" },
      ],
    }),
  );
  const whole = await files.run();
  assert(whole.ok);
  assert.deepEqual(
    whole.edits.map((e) => [e.path, e.oldText, e.newText]),
    [["a.ts", "one\ntwo\n", "1\n2\n"]],
  );
  assert.equal(whole.text, "Rewrote it.\n\nNot staged: ../b.ts is outside the project.");
  assert.deepEqual(files.calls, ["initialize", "aperture.acp.v1"]);

  const patch = await old((_, res) =>
    json(res, { diff: "--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n one\n-two\n+2\n" }),
  );
  const patched = await patch.run();
  assert(patched.ok && patched.edits[0]?.newText === "one\n2\n");

  const broken = await old((_, res) => json(res, { error: "No such model" }));
  assert.deepEqual(await broken.run(), {
    ok: false,
    error: "Helper stopped with an error: No such model",
  });
  const page = await old((_, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<h1>Welcome</h1>");
  });
  assert.deepEqual(await page.run(), {
    ok: false,
    error: "Helper answered with a web page. Check the address.",
  });
});

test("a follow-up knows what was said and builds on the change that waits, in either protocol", async (t) => {
  const applied = "password: correct-horse\nname: one\ncolor: red\n";
  const waits = applied.replace("red", "blue");
  const shown = (text: string) => text.replace("correct-horse", "[redacted]");
  const history: AgentInput["history"] = [
    { role: "user", content: "Make it blue" },
    { role: "assistant", content: "It is blue." },
  ];
  const input: Partial<AgentInput> = {
    instruction: "Name it two",
    files: [{ path: "a.yml", content: shown(applied) }],
    activePath: "a.yml",
    history,
    pendingEdits: [
      {
        id: "e1",
        path: "a.yml",
        oldText: applied,
        newText: waits,
        description: "Blue",
        status: "pending",
      },
    ],
  };
  const files = [{ path: "a.yml", content: shown(waits) }];
  const named = shown(waits).replace("one", "two");
  const diff = { type: "diff", path: "/a.yml", oldText: "name: one", newText: "name: two" };
  const update = { sessionUpdate: "tool_call", toolCallId: "1", content: [diff] };
  const speaks = await agent(t, (_, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const message of [
      { jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update } },
      { ...rpc({ stopReason: "end_turn" }), id: 3 },
    ])
      res.write(`data: ${JSON.stringify(message)}\n\n`);
    res.end();
  });
  const refuses = { initialize: (_: Body, res: ServerResponse) => json(res, {}, 400) };
  const answers = (reply: object) => agent(t, (_, res) => json(res, reply), refuses);
  const patch = " password: [redacted]\n-name: one\n+name: two\n color: blue\n";
  for (const [a, newText] of [
    [speaks, named],
    [await answers({ edits: [{ path: "a.yml", newText: named }] }), named],
    [await answers({ diff: `--- a/a.yml\n+++ b/a.yml\n@@ -1,3 +1,3 @@\n${patch}` }), named],
    // "Undo that": the file as the project has it is still news to the one with the change.
    [await answers({ edits: [{ path: "a.yml", newText: shown(applied) }] }), shown(applied)],
  ] as const) {
    const result = await a.run({ input });
    assert(result.ok);
    assert.deepEqual(
      result.edits.map((edit) => [edit.path, edit.oldText, edit.newText]),
      [["a.yml", applied, newText]],
    );
    const { params, ...body } = a.bodies.at(-1)!;
    const got = params ?? body;
    assert.deepEqual(got.files, files);
    assert.deepEqual(got.history, history);
    assert.deepEqual([got.selection, got.rules], [null, []]);
    assert.doesNotMatch(JSON.stringify(a.bodies), /correct-horse/);
  }

  // In Ask mode it is told as much, and may change nothing.
  const asked = await speaks.run({ input: { ...input, mode: "chat" } });
  assert(asked.ok && !asked.edits.length);
  const { prompt } = speaks.bodies.at(-1)!.params as { prompt: Array<{ text: string }> };
  const [task, said, list, hidden, answerOnly, ...more] = prompt.map(({ text }) => text);
  assert.equal(task, "Name it two");
  assert.match(said!, /^\n\n.*\n\nThe person:\n> Make it blue\n\nThe answer:\n> It is blue\.$/);
  assert.match(
    list!,
    /^\n\n.*\na\.yml\n\nOpen in the editor: a\.yml\n\nChanged already, .*: a\.yml$/,
  );
  assert.equal(hidden, `\n\n${REDACTED_RULE}`);
  assert.match(answerOnly!, /^\n\nAnswer only/);
  assert.deepEqual(more, []);
});

test("selected code and the rules for every project reach the agent, in either protocol", async (t) => {
  const standing = ["Always answer in Thai.", "Keep money in cents."];
  const selection = { path: "a.ts", text: "two", fromLine: 2, toLine: 2 };
  const input: Partial<AgentInput> = {
    history: [{ role: "user", content: "Hello" }],
    standing,
    selection,
  };
  const reply: Handler = (_, res) => json(res, { text: "Hi" });
  const speaks = await agent(t, reply);
  const old = await agent(t, reply, { initialize: (_, res) => json(res, {}, 400) });
  for (const a of [speaks, old]) {
    assert((await a.run({ input })).ok);
    const { params, ...body } = a.bodies.at(-1)!;
    const got = params ?? body;
    assert.deepEqual([got.selection, got.rules], [selection, standing]);
  }
  // The official kit passes on the prompt alone. The task is first, and the person's rules are next to it.
  const { prompt } = speaks.bodies.at(-1)!.params as { prompt: Array<{ text: string }> };
  const [task, rules, said, list, code, ...more] = prompt.map(({ text }) => text);
  assert.equal(task, "Fix it");
  assert.match(
    rules!,
    /^\n\nThe person's rules .*:\n- Always answer in Thai\.\n- Keep money in cents\.$/,
  );
  assert.match(said!, /^\n\nWhat was said before /);
  assert.match(list!, /^\n\nThe project's files, .*:\na\.ts$/);
  assert.equal(code, "\n\nSelected in the editor: line 2 of a.ts\n> two");
  assert.deepEqual(more, []);
});

test("Stop and the time limit tell the agent to stop, unless the account is gone", async (t) => {
  const working = async () => {
    let reached = () => {};
    const started = new Promise<void>((resolve) => (reached = resolve));
    return { a: await agent(t, () => reached()), started };
  };
  const stopped = await working();
  const stop = new AbortController();
  const run = stopped.a.run({ signal: stop.signal });
  await stopped.started;
  stop.abort();
  assert.deepEqual(await run, { ok: false, error: "Stopped." });
  assert.deepEqual(stopped.a.calls, [...PROTOCOL, "session/cancel"]);
  assert.deepEqual(stopped.a.bodies.at(-1)?.params, { sessionId: "s1" });
  assert(!("id" in stopped.a.bodies.at(-1)!), "a notification has no id");

  const late = await working();
  assert.deepEqual(await late.a.run({ signal: AbortSignal.timeout(300) }), {
    ok: false,
    error: "Helper did not finish in the time a run may take.",
  });
  assert.equal(late.a.calls.at(-1), "session/cancel");

  const gone = await working();
  const revoked = new AbortController();
  const cut = gone.a.run({ signal: revoked.signal, revoked: revoked.signal });
  await gone.started;
  revoked.abort();
  assert.equal((await cut).ok, false);
  assert.deepEqual(gone.a.calls, PROTOCOL);
});

test("an agent that is not there says so", async () => {
  const result = await runRemoteAcp(
    { endpoint: "http://127.0.0.1:9/acp", token: null, name: "Helper" },
    { instruction: "x", mode: "composer", files: [] } as unknown as AgentInput,
    () => {},
  );
  assert(!result.ok);
  assert.match(result.error, /^Helper could not be reached\./);
});

const update = (body: unknown) =>
  JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { update: body } });
const says = (text: string) =>
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

test(
  "what the agent says and does comes through while it works, and its change at the end",
  {
    timeout: 10_000,
  },
  async (t) => {
    let before: string[] = [];
    const a = await agent(t, (_, res) => {
      void (async () => {
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        // Cut in the middle of a line and of a character: neither may be lost.
        const line = Buffer.from(`${says("Looking ✓")}\n`);
        const cut = line.indexOf(Buffer.from("✓")) + 1;
        res.write(line.subarray(0, cut));
        await new Promise((resolve) => setTimeout(resolve, 20));
        res.write(line.subarray(cut));
        await a.heard("Looking ✓");
        const content = [{ type: "diff", path: "a.ts", oldText: "two", newText: "2" }];
        const tool = { sessionUpdate: "tool_call", toolCallId: "1", title: "Edit", content };
        res.write(`${update(tool)}\n`);
        await a.heard("Edit…");
        before = [...a.events];
        // No newline after the last line.
        res.end(JSON.stringify({ ...rpc({ stopReason: "end_turn" }), id: 3 }));
      })();
    });
    const result = await a.run();
    assert(result.ok && result.edits[0]?.newText === "one\n2\n");
    assert(!before.includes("edits"), "a change was offered before the agent had finished");
    assert.deepEqual(a.events.slice(before.length), ["edits", "done"]);
  },
);

test("a run that fails halfway keeps what it had said, and offers no change", async (t) => {
  const a = await agent(t, (_, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    const content = [{ type: "diff", path: "a.ts", oldText: "two", newText: "2" }];
    res.write(`data: ${says("Half")}\n\n`);
    res.write(
      `data: ${update({ sessionUpdate: "tool_call", toolCallId: "1", title: "Edit", content })}\n\n`,
    );
    res.end(`data: ${JSON.stringify(rpcError(-32000, "Out of credit"))}\n\n`);
  });
  assert.deepEqual(await a.run(), {
    ok: false,
    error: "Helper stopped with an error: Out of credit",
  });
  assert(a.said.includes("Half"));
  assert(!a.events.includes("edits") && !a.events.includes("done"));
});

const reads = (id: number) =>
  `data: ${JSON.stringify({ jsonrpc: "2.0", id, method: "fs/read_text_file", params: { path: "/a.ts" } })}\n\n`;

test("an agent that asks for many files at once gets them a few at a time, and none once the run is over", async (t) => {
  // It ends its turn when it has them all, or without waiting for one, or it is stopped.
  for (const [turn, sent] of [
    ["whole", 40],
    ["short", 8],
    ["stopped", 8],
  ] as const) {
    const stop = new AbortController();
    let answered = 0;
    let running = 0;
    let most = 0;
    let finish = () => {};
    // Answered once eight wait together, not after a fixed time: a busy machine is slow to send them.
    const held: Array<() => void> = [];
    let release: NodeJS.Timeout | undefined;
    const a = await agent(t, (body, res) => {
      if (body.method) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        for (let id = 100; id < 140; id++) res.write(reads(id));
        finish = () => res.end(`data: ${JSON.stringify(rpc({ stopReason: "end_turn" }))}\n\n`);
        if (turn === "short") finish();
        return;
      }
      assert.deepEqual(body.result, { content: "one\ntwo\n" });
      most = Math.max(most, ++running);
      if (turn === "stopped" && most === 8) stop.abort();
      held.push(() => {
        running--;
        res.writeHead(202).end();
        if (++answered === 40) finish();
      });
      clearTimeout(release);
      release = setTimeout(
        () => held.splice(0).forEach((answer) => answer()),
        held.length === 8 ? 20 : 1000,
      );
    });
    const result = await a.run({ signal: stop.signal });
    assert.equal(result.ok, turn !== "stopped", JSON.stringify(result));
    // The first eight may still be on their way. No other follows them.
    for (let i = 0; i < 100 && answered < sent; i++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.deepEqual([most, answered], [8, sent]);
  }
});

test("an agent that reads a file before its session has started is not kept waiting", async (t) => {
  let answered = () => {};
  const a = await agent(
    t,
    (body, res) => {
      if (body.method) return json(res, { text: "Hi" });
      res.writeHead(202).end();
      answered();
    },
    {
      "session/new": (_, res) => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        answered = () => res.end(`data: ${JSON.stringify(rpc({ sessionId: "s1" }))}\n\n`);
        res.write(reads(100));
      },
    },
  );
  const result = await a.run({ signal: AbortSignal.timeout(5000) });
  assert(result.ok && result.text === "Hi", JSON.stringify(result));
  assert.equal(a.bodies.at(-1)?.params?.sessionId, "s1");
});
