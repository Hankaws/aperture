import { createServer } from "node:http";
import { PORTABLE_HOST } from "./portable-demo-config.mjs";

export const LOCAL_HEADERS = Object.freeze({
  "Content-Security-Policy": "frame-ancestors 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(self), geolocation=()",
  "X-Frame-Options": "SAMEORIGIN",
});

const fixed = new Set(Object.keys(LOCAL_HEADERS).map((name) => name.toLowerCase()));
const proxyHeader =
  /^(?:forwarded|x-forwarded-.*|x-real-ip|cf-connecting-ip|true-client-ip|x-client-ip|x-vercel-.*|x-grok-.*|x-original-.*|x-rewrite-url|x-host)$/i;

function rawValues(request, key) {
  const found = [];
  for (let i = 0; i < request.rawHeaders.length; i += 2) {
    if (request.rawHeaders[i].toLowerCase() === key) found.push(request.rawHeaders[i + 1]);
  }
  return found;
}

/** No normalization or proxy inference of the Host or Origin supplied to the app. */
export function requestStatus(request, port) {
  const authority = PORTABLE_HOST + ":" + port;
  const origin = "http://" + authority;
  if (
    request.socket.localAddress !== PORTABLE_HOST ||
    request.socket.remoteAddress !== PORTABLE_HOST
  ) {
    return 403;
  }
  const hosts = rawValues(request, "host");
  if (hosts.length !== 1 || hosts[0] !== authority) return 403;
  if (request.rawHeaders.some((name, index) => index % 2 === 0 && proxyHeader.test(name)))
    return 403;
  const target = request.url ?? "";
  if (!target.startsWith("/") || target.startsWith("//") || target.includes("\\")) return 400;
  try {
    if (new URL(target, origin).origin !== origin) return 400;
  } catch {
    return 400;
  }
  if (!["GET", "HEAD", "POST"].includes(request.method)) return 405;
  if (
    rawValues(request, "upgrade").length ||
    rawValues(request, "connection").some((value) => /\bupgrade\b/i.test(value))
  ) {
    return 405;
  }
  const sites = rawValues(request, "sec-fetch-site");
  if (sites.length > 1 || (sites.length && !["same-origin", "none"].includes(sites[0]))) return 403;
  const origins = rawValues(request, "origin");
  if (origins.length > 1 || (origins.length && origins[0] !== origin)) return 403;
  if (request.method === "POST" && origins.length !== 1) return 403;
  return 0;
}

function pairs(headers) {
  if (Array.isArray(headers)) {
    const list = [];
    for (let i = 0; i < headers.length; i += 2) list.push([headers[i], headers[i + 1]]);
    return list;
  }
  return Object.entries(headers ?? {}).flatMap(([key, value]) =>
    (Array.isArray(value) ? value : [value]).map((v) => [key, v]),
  );
}

/** Enforce the headers at the final HTTP commit, even if Nitro supplies raw headers.
 * Existing route-specific CSP is retained as an additional, intersecting policy.
 */
export function protectResponse(response) {
  const write = response.writeHead;
  response.writeHead = function (status, reasonOrHeaders, headers) {
    const reason = typeof reasonOrHeaders === "string" ? reasonOrHeaders : undefined;
    const supplied = pairs(reason === undefined ? reasonOrHeaders : headers);
    const policies = [];
    const stored = this.getHeader("content-security-policy");
    if (stored !== undefined) policies.push(...(Array.isArray(stored) ? stored : [stored]));
    for (const name of this.getHeaderNames()) {
      if (fixed.has(name.toLowerCase()) || name.toLowerCase().startsWith("access-control-")) {
        this.removeHeader(name);
      }
    }
    const output = [];
    for (const [name, value] of supplied) {
      const key = name.toLowerCase();
      if (key === "content-security-policy") policies.push(value);
      if (!fixed.has(key) && !key.startsWith("access-control-")) output.push(name, value);
    }
    for (const policy of new Set(policies)) output.push("Content-Security-Policy", policy);
    for (const [name, value] of Object.entries(LOCAL_HEADERS)) output.push(name, value);
    return reason === undefined
      ? write.call(this, status, output)
      : write.call(this, status, reason, output);
  };
}

function reject(response, status) {
  response.statusCode = status;
  response.setHeader("Content-Type", "text/plain; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Connection", "close");
  if (status === 405) response.setHeader("Allow", "GET, HEAD, POST");
  response.end("Request not allowed in the local replay demo.");
}

function rejectSocket(socket, status) {
  if (!socket.writable) {
    socket.destroy();
    return;
  }
  const reason = status === 405 ? "Method Not Allowed" : "Bad Request";
  const lines = Object.entries(LOCAL_HEADERS).map(([name, value]) => name + ": " + value);
  socket.end(
    [
      `HTTP/1.1 ${status} ${reason}`,
      ...lines,
      "Connection: close",
      "Content-Length: 0",
      "",
      "",
    ].join("\r\n"),
  );
}

/** The pinned Nitro middleware is a handler, never a second listener. */
export function guardedServer(middleware, port) {
  function handle(request, response) {
    protectResponse(response);
    const status = requestStatus(request, port);
    if (status) return reject(response, status);
    try {
      Promise.resolve(middleware(request, response)).catch(() => {
        if (!response.headersSent) reject(response, 500);
        else response.destroy();
      });
    } catch {
      if (!response.headersSent) reject(response, 500);
      else response.destroy();
    }
  }
  // Node's automatic missing-Host response skips the application listener.
  // Our stricter raw Host check handles that case too, with the same headers.
  const server = createServer({ requireHostHeader: false }, handle);
  server.on("checkContinue", (request, response) => {
    if (!requestStatus(request, port)) response.writeContinue();
    handle(request, response);
  });
  server.on("checkExpectation", (_request, response) => {
    protectResponse(response);
    reject(response, 417);
  });
  server.on("clientError", (_error, socket) => rejectSocket(socket, 400));
  server.on("connect", (_request, socket) => rejectSocket(socket, 405));
  server.on("upgrade", (_request, socket) => rejectSocket(socket, 405));
  return server;
}
