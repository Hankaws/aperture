import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  askServer,
  inWords,
  isMissingPart,
  isNetworkError,
  isSignedOut,
  NO_ANSWER,
  wordsOf,
} from "./ask-server.ts";

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});

/** What a person reads when `answer` comes instead of a server function's own. */
async function read(answer: Response | Error): Promise<string> {
  globalThis.fetch = async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  };
  try {
    return `answered: ${(await askServer("/_serverFn/x")).status}`;
  } catch (error) {
    return (inWords(error) as Error).message;
  }
}

const html = (status: number) =>
  new Response("<!DOCTYPE html>\n<html><head><title>Bad gateway</title></head></html>", {
    status,
    headers: { "content-type": "text/html; charset=UTF-8" },
  });

test("no connection reads the same in every browser", async () => {
  for (const words of [
    "Failed to fetch",
    "Load failed",
    "NetworkError when attempting to fetch resource.",
  ])
    assert.equal(await read(new TypeError(words)), NO_ANSWER);
});

test("the page of a host in front of the server is not shown as text", async () => {
  assert.equal(
    await read(html(502)),
    "Aperture's server could not answer (502). Try again in a few minutes.",
  );
  const stopped = "An error occurred\n\nFUNCTION_INVOCATION_TIMEOUT\n\niad1::x7k2p-1767014400000\n";
  assert.match(await read(new Response(stopped, { status: 504 })), /^Aperture's server could not/);
  assert.match(await read(html(429)), /^Too many requests at this moment\./);
  assert.match(await read(html(413)), /^That is too much to send/);
  assert.match(await read(html(403)), /turned that request down \(403\)\. Reload the page/);
});

test("an answer in JSON with a sentence in it is said as it is", async () => {
  const closed = Response.json({ error: "Aperture is closed for a repair." }, { status: 503 });
  assert.equal(await read(closed), "Aperture is closed for a repair.");
  const bare = Response.json({ error: true, message: "HTTPError" }, { status: 500 });
  assert.match(await read(bare), /^Aperture's server could not answer \(500\)/);
});

test("a server function's own answer goes through untouched, an error too", async () => {
  const ours = (status: number, headers: Record<string, string> = {}) =>
    Response.json({ t: 1 }, { status, headers });
  assert.equal(await read(ours(200)), "answered: 200");
  assert.equal(await read(ours(500, { "x-tss-serialized": "true" })), "answered: 500");
  assert.equal(await read(ours(400, { "x-tss-raw-response": "thrown" })), "answered: 400");
  const missing = Response.json({ isNotFound: true }, { status: 404 });
  assert.equal(await read(missing), "answered: 404");
});

test("an ended session is said in words, and the page still knows it for one", () => {
  const said = inWords(new Error("Unauthorized")) as Error;
  assert.equal(said.message, "You are signed out. Sign in again.");
  assert.equal(isSignedOut(said), true);
  assert.equal(isSignedOut(new Error("Unauthorized")), true);
  assert.equal(isSignedOut(new Error("Not your project.")), false);
});

test("no connection is still known for that once it has words", () => {
  const said = inWords(new TypeError("Load failed"));
  assert.equal(isNetworkError(said), true);
  assert.equal(((said as Error).cause as Error).message, "Load failed");
});

test("a part of the page that is gone is no failed request: a reload brings it", () => {
  for (const words of [
    "Failed to fetch dynamically imported module: https://a.example/assets/jszip.min-DY.js",
    "error loading dynamically imported module: https://a.example/assets/jszip.min-DY.js",
    "Importing a module script failed.",
  ]) {
    const said = inWords(new TypeError(words));
    assert.match((said as Error).message, /^A part of Aperture did not load\. Reload the page/);
    assert.equal(isMissingPart(said), true);
    assert.equal(isNetworkError(new TypeError(words)), false);
  }
});

test("a message has the error's words, or the ones it was given", () => {
  assert.equal(
    wordsOf(new Error("That folder is empty."), "Could not open files"),
    "That folder is empty.",
  );
  assert.equal(wordsOf(new Error(""), "Could not open files"), "Could not open files");
  assert.equal(wordsOf("no error at all", "Could not open files"), "Could not open files");
});

test("the input check's list becomes a line, and every other error stays the one it is", () => {
  const issues = new Error(JSON.stringify([{ path: ["name"], message: "Too big" }]));
  assert.match((inWords(issues) as Error).message, /turned that request down \(name\)\./);
  const stopped = new DOMException("The operation was aborted.", "AbortError");
  for (const error of [new Error("Project not found."), new Error(""), stopped, { to: "/bot" }])
    assert.equal(inWords(error), error);
});
