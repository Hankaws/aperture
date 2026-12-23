/**
 * A paid model that costs nothing, for tests. Two parts:
 *
 * - `startModelStandIn()`, in the test: a loopback server that answers like an
 *   OpenAI-compatible provider, does what the test says next, and records each call.
 * - Loaded with `node --import` into the server under test, with
 *   APERTURE_TEST_MODEL_URL set: sends xAI's address there and refuses every other
 *   outside address, so no real provider can be reached. The app has no such setting.
 */
import http from "node:http";

const PROVIDER = "https://api.x.ai";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

const target = process.env.APERTURE_TEST_MODEL_URL;
if (target) {
  if (!LOOPBACK.has(new URL(target).hostname))
    throw new Error("APERTURE_TEST_MODEL_URL must be on loopback.");
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin === PROVIDER) return real(new URL(url.pathname, target), init);
    if (LOOPBACK.has(url.hostname)) return real(input, init);
    return Promise.reject(new TypeError(`Blocked in tests: ${url.hostname}`));
  };
}

const chunk = (delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;

/** What the model does with a call. */
export const answer = (content) => ({ delta: { content } });
export const callTool = (name, args) => ({
  delta: {
    tool_calls: [{ index: 0, id: "call_1", function: { name, arguments: JSON.stringify(args) } }],
  },
});
/** Starts to answer, then works until the caller hangs up. */
export const keepWorking = { delta: { content: "Working on it" }, open: true };
export const refuse = (status, message) => ({ status, message });

/** `calls` lists every request: its key, and whether the caller hung up before the end. */
export async function startModelStandIn(port = 0) {
  const calls = [];
  const plan = [];
  const server = http.createServer((request, response) => {
    const call = { key: request.headers.authorization, hungUp: false };
    calls.push(call);
    response.on("close", () => (call.hungUp = !response.writableFinished));
    request.resume();
    request.on("end", () => {
      const next = plan.shift() ?? refuse(500, "The test did not expect this call");
      if (next.status) {
        response.writeHead(next.status, { "content-type": "application/json" });
        return response.end(JSON.stringify({ error: { message: next.message } }));
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(chunk(next.delta));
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
