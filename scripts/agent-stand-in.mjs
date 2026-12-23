/**
 * Someone else's agent, for tests: a loopback server that speaks the Agent Client
 * Protocol over HTTP the way a bridge does, and says next what the test tells it to.
 */
import http from "node:http";

const update = (body) => ({
  jsonrpc: "2.0",
  method: "session/update",
  params: { sessionId: SESSION, update: body },
});
export const SESSION = "stand-in-session";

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

/** `calls` lists every request: its method, its key, its params, and whether the caller hung up. */
export async function startAgentStandIn() {
  const calls = [];
  const plan = [];
  let goOn = () => {};
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", async () => {
      const { id, method, params } = JSON.parse(raw);
      const call = { method, params, key: request.headers.authorization, hungUp: false };
      calls.push(call);
      response.on("close", () => (call.hungUp = !response.writableFinished));
      const reply = (body) => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id, ...body }));
      };
      if (method === "initialize") return reply({ result: { protocolVersion: 1 } });
      if (method === "session/new") return reply({ result: { sessionId: SESSION } });
      if (method === "session/cancel") return response.writeHead(202).end();
      const step = plan.shift() ?? fails("The test did not expect this call");
      const next = typeof step === "function" ? step(params) : step;
      if (next.error) return reply(next);
      response.writeHead(200, { "content-type": "text/event-stream" });
      const send = (message) => response.write(`data: ${JSON.stringify(message)}\n\n`);
      if (next.open) return send(says("Working on it"));
      for (const message of next.flat()) {
        if (message.wait) await new Promise((resolve) => (goOn = resolve));
        else send(message);
      }
      send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      response.end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/acp`,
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
