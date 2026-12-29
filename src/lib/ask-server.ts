/**
 * What a person reads when a server function fails. What the function itself refuses is a sentence
 * already. What comes from around it is not: the browser says "Failed to fetch", a host in front of
 * the server sends a page of HTML, the sign-in check says "Unauthorized", and the input check gives
 * a list of issues in JSON.
 */
import { errorText } from "./bot/error-text.ts";

export const NO_ANSWER = "Could not reach Aperture. Check your connection.";
const SIGNED_OUT = "You are signed out. Sign in again.";
const MISSING_PART = "A part of Aperture did not load. Reload the page and try again.";

/**
 * True when a file of the page itself did not come: without a connection, or in a tab that was open
 * while a new version went live, since the files of the old one are gone then.
 */
export function isMissingPart(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.message === MISSING_PART ||
    /dynamically imported module|importing a module script failed/i.test(error.message)
  );
}

/** True when the request never got an answer: offline, a dropped connection, a blocked host. */
export function isNetworkError(error: unknown): boolean {
  if (!(error instanceof TypeError) || isMissingPart(error)) return false;
  return error.message === NO_ANSWER || /fetch|network|load failed/i.test(error.message);
}

/** The server's answer when nobody is signed in (`UnauthorizedError` in auth/verify.server.ts). */
export function isSignedOut(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.message === "Unauthorized" || error.message === SIGNED_OUT;
}

/** For an answer with an error's status and no words for a person in it. */
export function withoutWords(status: number): string {
  if (status >= 500)
    return `Aperture's server could not answer (${status}). Try again in a few minutes.`;
  if (status === 413) return "That is too much to send at once.";
  if (status === 429) return "Too many requests at this moment. Try again in a minute.";
  return `Aperture's server turned that request down (${status}). Reload the page and try again.`;
}

/** What every answer of a server function carries, an error too. */
const OURS = ["x-tss-serialized", "x-tss-raw-response"];

/** `fetch` for server functions. An error that none of them answered with becomes one with words. */
export async function askServer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const answer = await fetch(input, init);
  if (answer.ok || OURS.some((header) => answer.headers.has(header))) return answer;
  const said = (await answer
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown; isNotFound?: unknown } | null;
  // How the router says that something is not there. It reads that itself.
  if (said?.isNotFound) return answer;
  throw new Error(typeof said?.error === "string" ? said.error : withoutWords(answer.status));
}

/** The same error with words a person can use. One that has them already stays as it is. */
export function inWords(error: unknown): unknown {
  if (isMissingPart(error)) return new Error(MISSING_PART, { cause: error });
  if (isNetworkError(error)) return new TypeError(NO_ANSWER, { cause: error });
  if (isSignedOut(error)) return new Error(SIGNED_OUT, { cause: error });
  if (!(error instanceof Error)) return error;
  const text = errorText(error, "");
  return text && text !== error.message.trim() ? new Error(text, { cause: error }) : error;
}

/** What a message on the page says for `error`: its words, or `fallback` when it has none. */
export function wordsOf(error: unknown, fallback: string): string {
  return errorText(inWords(error), fallback);
}
