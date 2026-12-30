/**
 * A paid model that costs nothing, for tests. Two parts:
 *
 * - `startModelStandIn()`, in the test: a loopback server that answers like an
 *   OpenAI-compatible provider, does what the test says next, and records each call.
 * - Loaded with `node --import` into the server under test, with
 *   APERTURE_TEST_MODEL_URL set: sends xAI's address there and refuses every other
 *   outside address, so no real provider can be reached. The app has no such setting.
 *   APERTURE_TEST_SECOND_MODEL_URL does the same for OpenAI's address.
 *
 * `startToolStandIn()` and APERTURE_TEST_TOOLS_URL do the same for someone's MCP
 * server at TOOLS_URL: the app takes only a public https address.
 */
import dns from "node:dns/promises";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";

export const TOOLS_URL = "https://tools.example/mcp";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

const { APERTURE_TEST_MODEL_URL, APERTURE_TEST_SECOND_MODEL_URL, APERTURE_TEST_TOOLS_URL } =
  process.env;
if (APERTURE_TEST_MODEL_URL) {
  const targets = {
    "https://api.x.ai": APERTURE_TEST_MODEL_URL,
    "https://api.openai.com": APERTURE_TEST_SECOND_MODEL_URL,
    [new URL(TOOLS_URL).origin]: APERTURE_TEST_TOOLS_URL,
  };
  for (const target of Object.values(targets))
    if (target && !LOOPBACK.has(new URL(target).hostname))
      throw new Error("A stand-in must be on loopback.");
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const target = targets[url.origin];
    if (target) return real(new URL(url.pathname, target), init);
    if (LOOPBACK.has(url.hostname)) return real(input, init);
    return Promise.reject(new TypeError(`Blocked in tests: ${url.hostname}`));
  };
  // The name exists nowhere. Its address only has to look public: nothing connects to it.
  const { lookup } = dns;
  dns.lookup = async (host, options) =>
    host === new URL(TOOLS_URL).hostname
      ? [{ address: "192.0.2.1", family: 4 }]
      : lookup(host, options);
  syncBuiltinESMExports();
}

const line = (data) => `data: ${JSON.stringify(data)}\n\n`;

/** What the model does with a call. */
export const answer = (content) => ({ delta: { content } });
export const callTool = (name, args) => ({
  delta: {
    tool_calls: [{ index: 0, id: "call_1", function: { name, arguments: JSON.stringify(args) } }],
  },
});
/** Starts to answer, then works until the caller hangs up. */
export const keepWorking = { delta: { content: "Working on it" }, open: true };
/** Thinks until the promise settles, then does it. */
export const after = (until, next) => ({ ...next, until });
export const refuse = (status, message) => ({ status, message });
/** What a call used, said after its answer. Without it the model keeps that to itself. */
export const USED = { prompt_tokens: 9_000, completion_tokens: 200, total_tokens: 9_200 };
export const told = (next) => ({ ...next, usage: USED });

/** How Tab's prompt begins. It asks by itself after something was typed, at any moment. */
const TAB = "You complete code at the cursor";

/**
 * `calls` lists every request: its key, its body, and whether the caller hung up before the end.
 * Tab's are left out and get an empty answer, so that none takes what the test planned.
 */
export async function startModelStandIn(port = 0) {
  const calls = [];
  const plan = [];
  const server = http.createServer((request, response) => {
    const call = { key: request.headers.authorization, body: "", hungUp: false };
    calls.push(call);
    response.on("close", () => (call.hungUp = !response.writableFinished));
    request.setEncoding("utf8");
    request.on("data", (part) => (call.body += part));
    request.on("end", async () => {
      const byTab = call.body.includes(TAB);
      if (byTab) calls.splice(calls.indexOf(call), 1);
      const next = byTab
        ? answer("")
        : (plan.shift() ?? refuse(400, "The test did not expect this call"));
      await next.until;
      if (next.status) {
        response.writeHead(next.status, { "content-type": "application/json" });
        return response.end(JSON.stringify({ error: { message: next.message } }));
      }
      if (call.body && !JSON.parse(call.body).stream) {
        response.writeHead(200, { "content-type": "application/json" });
        return response.end(
          JSON.stringify({ choices: [{ message: next.delta }], usage: next.usage }),
        );
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(line({ choices: [{ delta: next.delta }] }));
      if (next.usage) response.write(line({ choices: [], usage: next.usage }));
      if (!next.open) response.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    calls,
    will: (...next) => plan.splice(0, plan.length, ...next),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/**
 * An MCP server with one tool that reads and one that writes. `calls` lists each tool
 * call: its name, its arguments and the caller's key. While `holds` is set it takes calls
 * and answers none before `release`. `close` takes it down, and `open` brings it back at the same address.
 */
export async function startToolStandIn() {
  const calls = [];
  const held = [];
  const standIn = { calls, holds: false };
  standIn.release = () => held.splice(0).forEach((answer) => answer());
  const tools = [
    { name: "search_issues", annotations: { readOnlyHint: true } },
    { name: "create_issue", description: "Creates an issue." },
  ];
  const server = http.createServer(async (request, response) => {
    let raw = "";
    for await (const part of request) raw += part;
    const { id, method, params } = JSON.parse(raw);
    if (method === "tools/call") {
      calls.push({ ...params, key: request.headers.authorization });
      if (standIn.holds) await new Promise((resolve) => held.push(resolve));
    }
    const text = `${params.name} is done (${calls.length}).`;
    const result = method === "tools/list" ? { tools } : { content: [{ type: "text", text }] };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
  let port = 0;
  standIn.open = async () => {
    await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
    ({ port } = server.address());
    standIn.url = `http://127.0.0.1:${port}`;
  };
  standIn.close = () => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  await standIn.open();
  return standIn;
}
