/**
 * Someone else's agent, for tests: a loopback server that speaks the Agent Client
 * Protocol over HTTP, and says next what the test tells it to. At `url` it answers in
 * the reply, the way a bridge does. At `streamsUrl` it uses the protocol's own
 * transport: requests are only accepted, and everything is said on streams beside them.
 */
import http from "node:http";

const update = (body) => ({
  jsonrpc: "2.0",
  method: "session/update",
  params: { sessionId: SESSION, update: body },
});
export const SESSION = "stand-in-session";
const CONNECTION = "stand-in-connection";
const COOKIE = "machine=7";

/** What the agent does with a prompt. A function gets the prompt's params first. */
export const says = (text) =>
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
/** As Claude Code reports an edit: the lines it replaced, then only that it is done. */
export const edits = (path, oldText, newText) => {
  const toolCallId = `edit ${path}`;
  const content = [{ type: "diff", path, oldText, newText }];
  return [
    update({ sessionUpdate: "tool_call", toolCallId, title: "Edit", kind: "edit", content }),
    update({ sessionUpdate: "tool_call_update", toolCallId, status: "completed" }),
  ];
};
/** Holds the reply here until the test calls `goOn`. */
export const waits = { wait: true };
export const fails = (message) => ({ error: { code: -32000, message } });
/** Starts to answer, then works until it is told to stop or the caller hangs up. */
export const keepsWorking = { open: true };

const OPTIONS = [
  { optionId: "yes", name: "Allow", kind: "allow_once" },
  { optionId: "always", name: "Always allow this", kind: "allow_always" },
  { optionId: "no", name: "Reject", kind: "reject_once" },
];
/** Asks for something and waits. `then` gets the reply, and gives what the agent does next. */
const requests = (method, params, then) => ({ method, params, then });
/** Asks before a step. `then` gets the option picked, or null when it was cancelled. */
export const asks = (toolCall, then) =>
  requests(
    "session/request_permission",
    { toolCall: { toolCallId: toolCall.title, ...toolCall }, options: OPTIONS },
    ({ result }) => then(result.outcome.optionId ?? null),
  );
/** Opens a file. `then` gets its text, or why it may not be read. */
export const reads = (path, then) =>
  requests("fs/read_text_file", { path }, ({ result, error }) =>
    then(result ? result.content : error.message),
  );
/** Writes a whole file. `then` gets why it was refused, or null. */
export const writes = (path, content, then) =>
  requests("fs/write_text_file", { path, content }, ({ error }) => then(error?.message ?? null));

/**
 * `calls` lists every request: its method, its key, its params, and whether the caller
 * hung up. An answer to the agent is listed as "answer", with its result or error as params.
 */
export async function startAgentStandIn() {
  const calls = [];
  const plan = [];
  const streams = {};
  let goOn = () => {};
  let answered = () => {};
  let asked = 0;
  const server = http.createServer((request, response) => {
    const { headers, method: verb, url } = request;
    const official = url === "/streams";
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", async () => {
      const { id, method, params, result, error } = raw ? JSON.parse(raw) : {};
      if (verb !== "POST" || (official && method !== "initialize")) {
        const known = headers["acp-connection-id"] === CONNECTION && headers.cookie === COOKIE;
        if (!known) return response.writeHead(404).end("Unknown connection");
      }
      if (verb === "GET") {
        response.writeHead(200, { "content-type": "text/event-stream" }).flushHeaders();
        streams[headers["acp-session-id"] ?? "connection"] = response;
        return;
      }
      if (verb === "DELETE") return response.writeHead(202).end();
      const key = headers.authorization;
      if (!method) {
        calls.push({ method: "answer", params: result ?? error, key });
        response.writeHead(headers["acp-session-id"] === SESSION ? 202 : 400).end();
        return answered({ result, error });
      }
      const call = { method, params, key, hungUp: false };
      calls.push(call);
      if (method === "session/cancel") return response.writeHead(202).end();
      const write = (to, message) => to.write(`data: ${JSON.stringify(message)}\n\n`);
      const reply = (body) => {
        const message = { jsonrpc: "2.0", id, ...body };
        if (official && method !== "initialize") {
          response.writeHead(202).end();
          return write(streams[headers["acp-session-id"] ?? "connection"], message);
        }
        response.writeHead(200, {
          "content-type": "application/json",
          ...(official && { "acp-connection-id": CONNECTION, "set-cookie": `${COOKIE}; Path=/` }),
        });
        response.end(JSON.stringify(message));
      };
      if (method === "initialize") return reply({ result: { protocolVersion: 1 } });
      if (method === "session/new") return reply({ result: { sessionId: SESSION } });
      const step = plan.shift() ?? fails("The test did not expect this call");
      const next = typeof step === "function" ? step(params) : step;
      if (next.error) return reply(next);
      if (official) response.writeHead(202).end();
      else response.writeHead(200, { "content-type": "text/event-stream" });
      const line = official ? streams[SESSION] : response;
      line.on("close", () => (call.hungUp = !line.writableFinished));
      const send = (message) => write(line, message);
      if (next.open) return send(says("Working on it"));
      const act = async (steps) => {
        for (const { wait, then, ...say } of steps.flat()) {
          if (wait) await new Promise((resolve) => (goOn = resolve));
          else if (then) {
            const reply = new Promise((resolve) => (answered = resolve));
            const about = { sessionId: SESSION, ...say.params };
            send({ jsonrpc: "2.0", id: asked++, method: say.method, params: about });
            await act(then(await reply) ?? []);
          } else send(say);
        }
      };
      await act(next);
      send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      line.end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const at = `http://127.0.0.1:${server.address().port}`;
  return {
    url: `${at}/acp`,
    streamsUrl: `${at}/streams`,
    calls,
    will: (...next) => {
      calls.length = 0;
      plan.splice(0, plan.length, ...next);
    },
    goOn: () => goOn(),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
