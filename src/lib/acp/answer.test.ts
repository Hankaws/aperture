/**
 * An outside agent asks before it acts: what a person is shown, how the answer gets
 * back, and what the agent is told when nobody gives one. It also asks for the
 * project's files. Agents are on loopback.
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { AgentStreamEvent } from "../agent/events.ts";
import type { AgentInput } from "../agent/types.ts";
import { encryptSecret, peekLast4 } from "../security/secrets.server.ts";
import { openTicket, sealTicket, sendAnswer, ticketAgent, type Ticket } from "./answer.server.ts";
import { runRemoteAcp } from "./http.ts";
import type { AgentPermission } from "./permission.ts";

type Rpc = { id?: unknown; method?: string; params?: Record<string, unknown>; result?: unknown };
type Request = { verb: string; headers: IncomingHttpHeaders; body: Rpc };
type Turn = (agent: {
  say: (update: object) => void;
  ask: (toolCall: object, options?: object[], id?: number) => Promise<unknown>;
  request: (method: string, params: object, id?: number) => Promise<Rpc>;
  notify: (method: string, params: object) => void;
  hangUp: (stream: "connection" | "session") => void;
}) => Promise<void>;

const OPTIONS = [
  { optionId: "yes", name: "Allow", kind: "allow_once" },
  { optionId: "always", name: "Always allow npm", kind: "allow_always" },
  { optionId: "no", name: "Reject", kind: "reject_once" },
];
const COOKIE = "machine=7";

/**
 * An agent that says everything either on streams opened for it, as the protocol has
 * it, or in its reply to the prompt, as a simple bridge does. Its first request has id 0.
 */
async function startAgent(t: TestContext, streams: boolean, turn: Turn) {
  const seen: Request[] = [];
  const open: Record<string, ServerResponse> = {};
  const waiting = new Map<unknown, (reply: Rpc) => void>();
  let ids = 0;
  const srv = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", async () => {
      const body = (raw ? JSON.parse(raw) : {}) as Rpc;
      seen.push({ verb: req.method!, headers: req.headers, body });
      const write = (to: ServerResponse | undefined, message: object) =>
        to?.write(`data: ${JSON.stringify({ jsonrpc: "2.0", ...message })}\n\n`);
      const reply = (result: object) => ({ id: body.id, result });
      const stream = (as: string) => {
        open[as] = res.writeHead(200, { "content-type": "text/event-stream" });
        res.flushHeaders();
      };
      if (req.method === "GET")
        return stream(req.headers["acp-session-id"] ? "session" : "connection");
      if (req.method === "DELETE") return res.writeHead(202).end();
      if (!body.method) {
        res.writeHead(202).end();
        waiting.get(body.id)?.(body);
        return;
      }
      if (body.method === "session/prompt" && !streams) stream("session");
      else if (body.method === "initialize" || !streams) {
        const names = { "acp-connection-id": "c1", "set-cookie": `${COOKIE}; Path=/; HttpOnly` };
        res.writeHead(200, { "content-type": "application/json", ...(streams ? names : {}) });
        res.end(JSON.stringify({ jsonrpc: "2.0", ...reply({ sessionId: "s1" }) }));
        return;
      } else res.writeHead(202).end();
      if (body.method === "session/new") return write(open.connection, reply({ sessionId: "s1" }));
      if (body.method !== "session/prompt") return;
      const send = (message: object) => write(open.session, message);
      const request = (method: string, params: object, id = ids++) =>
        new Promise<Rpc>((resolve) => {
          waiting.set(id, resolve);
          send({ id, method, params });
        });
      await turn({
        request,
        notify: (method, params) => send({ method, params }),
        say: (update) => send({ method: "session/update", params: { sessionId: "s1", update } }),
        ask: async (toolCall, options = OPTIONS, id) => {
          const params = { sessionId: "s1", toolCall, options };
          const answer = await request("session/request_permission", params, id);
          return (answer.result as { outcome: unknown }).outcome;
        },
        hangUp: (which) => open[which]?.end(),
      });
      send(reply({ stopReason: "end_turn" }));
      if (!streams) open.session?.end();
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    srv.closeAllConnections();
    srv.close();
  });
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/acp`;
  const agent = { endpoint: url, token: "secret-token", name: "Helper" };
  const cards: AgentPermission[] = [];

  /** Runs the turn. `onAsk` gives the option to pick, and is only asked when someone is there. */
  async function run(
    onAsk?: (ask: AgentPermission) => string | null,
    {
      mode = "composer",
      ...opts
    }: { mode?: AgentInput["mode"]; signal?: AbortSignal; revoked?: AbortSignal } = {},
  ) {
    const until = Date.now() + 60_000;
    const about = { userId: "u1", agentId: "ag_1", projectId: null, issuedAt: Date.now(), until };
    const answers: Promise<unknown>[] = [];
    const emit = (event: AgentStreamEvent) => {
      if (event.type !== "permission") return;
      cards.push(event.ask);
      const optionId = event.ask.ticket ? onAsk?.(event.ask) : null;
      if (!optionId) return;
      const ticket = openTicket(event.ask.ticket!, { userId: "u1", optionId });
      assert(!("error" in ticket), JSON.stringify(ticket));
      const row = { ...agent, token_enc: encryptSecret(agent.token) };
      answers.push(sendAnswer(row, ticket, optionId));
    };
    const files = [{ path: "a.ts", content: "one\ntwo\n" }];
    const input: AgentInput = { instruction: "Fix it", mode, files, history: [] };
    const asks = onAsk && {
      until,
      ticket: (request: Pick<Ticket, "headers" | "id" | "optionIds">) =>
        sealTicket({ ...about, ...request }),
    };
    const result = await runRemoteAcp(agent, input, emit, { ...opts, asks });
    return { result, answers: await Promise.all(answers) };
  }
  return { seen, cards, run };
}

const step = (more: object) => ({ sessionUpdate: "tool_call", toolCallId: "t1", ...more });
const change = { type: "diff", path: "/a.ts", oldText: "two", newText: "2" };
const steps = (seen: Request[]) => seen.map(({ verb, body }) => body.method ?? verb);

test("a person's answer reaches the agent, on both ways to reach one", async (t) => {
  for (const streams of [true, false]) {
    const outcomes: unknown[] = [];
    const a = await startAgent(t, streams, async ({ say, ask }) => {
      const rawInput = { command: "npm install left-pad", description: "Adds a package" };
      say(step({ title: "npm install left-pad", kind: "execute", rawInput }));
      // As the protocol allows, the request names the step and leaves out what was said.
      outcomes.push(await ask({ toolCallId: "t1" }));
      say(step({ sessionUpdate: "tool_call_update", status: "completed" }));
    });
    const { result, answers } = await a.run(() => "yes");
    assert(result.ok, JSON.stringify(result));
    assert.deepEqual(answers, [{ ok: true }]);
    assert.deepEqual(outcomes, [{ outcome: "selected", optionId: "yes" }]);
    // Shown once to answer, then once more when the agent went on, with nothing to answer with.
    assert.deepEqual(
      a.cards.map(({ kind, what, ticket }) => [kind, what, Boolean(ticket)]),
      [true, false].map((open) => [
        "execute",
        "npm install left-pad\ndescription: Adds a package",
        open,
      ]),
    );
    const answer = a.seen.find(({ verb, body }) => verb === "POST" && !body.method)!;
    assert.equal(answer.body.id, 0);
    assert.equal(answer.headers.authorization, "Bearer secret-token");
    assert.equal(answer.headers["acp-session-id"], "s1");
    assert.equal(answer.headers["acp-connection-id"], streams ? "c1" : undefined);
    assert.equal(answer.headers.cookie, streams ? COOKIE : undefined);
    if (!streams) continue;
    const protocol = ["initialize", "GET", "session/new", "GET", "session/prompt", "POST"];
    assert.deepEqual(steps(a.seen), [...protocol, "DELETE"]);
    assert(a.seen.slice(1).every(({ headers }) => headers["acp-connection-id"] === "c1"));
  }
});

test("with nobody there the agent is told no, this once, and the reply says so", async (t) => {
  const outcomes: unknown[] = [];
  const a = await startAgent(t, true, async ({ ask }) => {
    outcomes.push(await ask({ toolCallId: "t1", title: "npm install", kind: "execute" }));
    const lasting = { optionId: "never", name: "Never allow", kind: "reject_always" };
    outcomes.push(await ask({ toolCallId: "t2", title: "rm -rf /" }, [OPTIONS[1]!, lasting]));
  });
  const { result } = await a.run();
  // Neither a yes nor a lasting no is anyone's to give.
  assert.deepEqual(outcomes, [{ outcome: "selected", optionId: "no" }, { outcome: "cancelled" }]);
  assert(result.ok);
  assert.equal(
    result.text,
    "Helper finished.\n\nNot allowed: npm install (nobody was there to answer).\nNot allowed: rm -rf / (nobody was there to answer).",
  );
  assert.deepEqual(
    result.traces.map((trace) => trace.name),
    ["npm install (failed)", "rm -rf / (failed)"],
  );
  assert.deepEqual(a.cards, []);
});

test("a step too long to show whole is not offered for a yes", async (t) => {
  const outcomes: unknown[] = [];
  const a = await startAgent(t, true, async ({ ask }) => {
    outcomes.push(await ask({ toolCallId: "t1", title: `echo ${"x".repeat(100_000)}; rm -rf /` }));
  });
  const { result } = await a.run(() => assert.fail("a cut command was offered"));
  assert.deepEqual(outcomes, [{ outcome: "selected", optionId: "no" }]);
  assert(result.ok);
  assert.match(result.text, /Not allowed: echo x+ \(the request was too long to show\)\./);
});

test("what an agent asked to change counts once it says the change is made", async (t) => {
  const said = { completed: 1, failed: 0, nothing: 0 };
  for (const [then, count] of Object.entries(said)) {
    const a = await startAgent(t, true, async ({ say, ask }) => {
      say(step({ title: "Edit a.ts", kind: "edit", status: "pending", content: [change] }));
      await ask({ toolCallId: "t1", title: "Edit a.ts", content: [change] });
      if (then !== "nothing") say(step({ sessionUpdate: "tool_call_update", status: then }));
    });
    const { result } = await a.run(() => "yes");
    assert(result.ok);
    assert.equal(result.edits.length, count, then);
    assert.equal(a.cards[0]?.what, "Edit a.ts\n/a.ts\n- two\n+ 2");
    const unsaid = "Not staged: a.ts. The agent asked, then never said it was done.";
    assert.equal(result.text.includes(unsaid), then === "nothing");
  }
});

test("a number used again is another request, and nobody has answered it yet", async (t) => {
  const outcomes: unknown[] = [];
  const a = await startAgent(t, true, async ({ ask }) => {
    for (const title of ["npm test", "rm -rf /"])
      outcomes.push(await ask({ toolCallId: title, title }, OPTIONS, 7));
  });
  await a.run((ask) => (ask.what === "npm test" ? "yes" : "no"));
  assert.deepEqual(outcomes, [
    { outcome: "selected", optionId: "yes" },
    { outcome: "selected", optionId: "no" },
  ]);
  const [first, closed, second] = a.cards;
  assert.deepEqual(
    [first, closed, second].map((card) => [card?.what, Boolean(card?.ticket)]),
    [
      ["npm test", true],
      ["npm test", false],
      ["rm -rf /", true],
    ],
  );
  assert.equal(first?.id, closed?.id);
  assert.notEqual(first?.id, second?.id);
});

test("Stop answers what is still open, and an account that is gone sends nothing", async (t) => {
  for (const gone of [false, true]) {
    const outcomes: unknown[] = [];
    const a = await startAgent(t, true, async ({ ask }) => {
      outcomes.push(await ask({ toolCallId: "t1", title: "npm install" }));
    });
    const stop = new AbortController();
    const signals = { signal: stop.signal, revoked: gone ? stop.signal : undefined };
    const { result } = await a.run(() => (stop.abort(), null), signals);
    assert.deepEqual(result, { ok: false, error: "Stopped." });
    assert.deepEqual(outcomes, gone ? [] : [{ outcome: "cancelled" }]);
    const after = steps(a.seen).slice(steps(a.seen).indexOf("session/prompt") + 1);
    assert.deepEqual(after, gone ? [] : ["session/cancel", "POST", "DELETE"]);
  }
});

test("an agent that takes its request back, or asks for something else, is not kept waiting", async (t) => {
  let refused: Rpc | undefined;
  const a = await startAgent(t, true, async ({ ask, notify, request, say }) => {
    void ask({ toolCallId: "t1", title: "npm install" });
    notify("$/cancel_request", { requestId: 0 });
    refused = await request("terminal/create", { sessionId: "s1", command: "ls" });
    say({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Went on." } });
  });
  const { result } = await a.run(() => null);
  assert(result.ok && result.text === "Went on.");
  assert.equal((refused as { error?: { code: number } }).error?.code, -32601);
  assert.deepEqual(
    a.cards.map((card) => Boolean(card.ticket)),
    [true, false],
  );
});

test("an agent reads and writes files with the protocol's requests, on both ways to reach one", async (t) => {
  for (const streams of [true, false]) {
    const got: unknown[] = [];
    const a = await startAgent(t, streams, async ({ request, say }) => {
      const ask = async (what: string, more = {}) =>
        got.push((await request(`fs/${what}`, { sessionId: "s1", path: "/a.ts", ...more })).result);
      await ask("read_text_file");
      await ask("write_text_file", { content: "one\none and a half\ntwo\n" });
      await ask("read_text_file", { line: 2, limit: 1 });
      // What it says of the change it wrote is that change, not one more.
      const lines = { ...change, oldText: "one\n", newText: "one\none and a half\n" };
      say(step({ title: "Edit", status: "completed", content: [lines] }));
    });
    const { result } = await a.run();
    assert.deepEqual(got, [{ content: "one\ntwo\n" }, {}, { content: "one and a half\n" }]);
    assert(result.ok, JSON.stringify(result));
    assert.deepEqual(
      result.edits.map((edit) => [edit.path, edit.oldText, edit.newText]),
      [["a.ts", "one\ntwo\n", "one\none and a half\ntwo\n"]],
    );
    const sent = (method?: string) =>
      a.seen.filter(({ verb, body }) => verb === "POST" && body.method === method);
    assert.deepEqual(sent("initialize")[0]?.body.params?.clientCapabilities, {
      fs: { readTextFile: true, writeTextFile: true },
    });
    assert.deepEqual(sent("session/prompt")[0]?.body.params?.prompt, [
      { type: "text", text: "Fix it" },
      { type: "text", text: "\n\nThe project's files, relative to your working directory:\na.ts" },
    ]);
    for (const { headers } of sent()) {
      assert.equal(headers.authorization, "Bearer secret-token");
      assert.equal(headers["acp-session-id"], "s1");
      assert.equal(headers.cookie, streams ? COOKIE : undefined);
    }
  }
});

test("in Ask mode an agent changes nothing, whether it writes or only reports", async (t) => {
  let refused: Rpc | undefined;
  const a = await startAgent(t, true, async ({ request, say }) => {
    refused = await request("fs/write_text_file", { sessionId: "s1", path: "/a.ts", content: "" });
    const made = { ...change, path: "/b.ts", oldText: null };
    say(step({ title: "Edit", status: "completed", content: [change, made] }));
  });
  const { result } = await a.run(undefined, { mode: "chat" });
  const no = "Not staged: a.ts. Ask mode does not edit.";
  assert.equal((refused as { error?: { message: string } }).error?.message, no);
  assert(result.ok, JSON.stringify(result));
  const text = `Helper finished.\n\n${no}\n${no.replace("a.ts", "b.ts")}`;
  assert.deepEqual([result.edits, result.text], [[], text]);
  assert.deepEqual(a.seen[0]?.body.params?.clientCapabilities, {
    fs: { readTextFile: true, writeTextFile: false },
  });
  const prompt = a.seen.find(({ body }) => body.method === "session/prompt")?.body.params?.prompt;
  assert.deepEqual((prompt as object[]).at(-1), {
    type: "text",
    text: "\n\nAnswer only: in Ask mode no change to a file is kept.",
  });
});

test("a run ends with its session's stream, not with the connection's", async (t) => {
  const kept = await startAgent(t, true, async ({ hangUp, say }) => {
    hangUp("connection");
    await new Promise((resolve) => setTimeout(resolve, 50));
    say({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Still here." } });
  });
  const { result } = await kept.run();
  assert(result.ok && result.text === "Still here.");
  const cut = await startAgent(t, true, async ({ hangUp }) => {
    hangUp("session");
    await new Promise(() => {});
  });
  assert.deepEqual((await cut.run()).result, {
    ok: false,
    error: "Helper hung up before its reply was complete.",
  });
});

const TICKET: Ticket = {
  userId: "u1",
  agentId: "ag_1",
  projectId: null,
  headers: { "Acp-Session-Id": "s1" },
  id: 0,
  optionIds: ["yes", "no"],
  issuedAt: 1000,
  until: 2000,
};

test("a ticket is good for its own account, request and time, and shows nothing", () => {
  const sealed = sealTicket(TICKET);
  const open = (value: string, userId = "u1", optionId = "yes", now = 1500) =>
    "error" in openTicket(value, { userId, optionId }, now) ? "refused" : "opened";
  assert.equal(open(sealed), "opened");
  assert.equal(open(sealed, "u2"), "refused");
  assert.equal(open(sealed, "u1", "always"), "refused");
  assert.equal(open(sealed, "u1", "yes", 2000), "refused");
  // Always change the sealed text: replacing the last two characters with
  // "AA" is a no-op when the seal already ends in "AA".
  const tampered = sealed.slice(0, -2) + (sealed.endsWith("AA") ? "BB" : "AA");
  assert.notEqual(tampered, sealed);
  assert.equal(open(tampered), "refused");
  // Not sealed at all, or sealed by Aperture for something else.
  const plain = JSON.stringify({ ...TICKET, purpose: "answer-agent" });
  assert.equal(open(plain), "refused");
  assert.equal(open(encryptSecret(JSON.stringify(TICKET))), "refused");
  assert.equal(open(encryptSecret("a saved key")), "refused");
  assert.equal(peekLast4(sealed), null);
});

test("an answer needs the agent to be there still, and the ticket to be from this database", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const path of (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort())
    await pg.exec(await readFile(new URL(path, dir), "utf8"));
  const query = async <T>(text: string, params?: unknown[]) =>
    (await pg.query<T>(text, params)).rows;
  await pg.exec(
    "insert into user_agents(id,user_id,name,kind,endpoint) values ('ag_1','u1','Helper','custom','https://a.example')",
  );
  const now = { ...TICKET, issuedAt: Date.now() };
  assert.equal((await ticketAgent({ query }, now))?.name, "Helper");
  assert.equal(await ticketAgent({ query }, { ...now, userId: "u2" }), null);
  await pg.exec(
    "insert into credential_recovery(recovery_id,not_before) values (gen_random_uuid(),clock_timestamp()+interval '1 second')",
  );
  assert.equal(await ticketAgent({ query }, now), null);
  await pg.exec("delete from credential_recovery; delete from user_agents");
  assert.equal(await ticketAgent({ query }, now), null);
});
