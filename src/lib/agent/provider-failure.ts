/**
 * What went wrong between the agent and a model, and what may happen next. One rule
 * decides: a request the provider may charge for is never sent again, to the same model
 * or to the project's second one. Paying twice is the person's choice.
 *
 * Shared by the server and the browser, which calls a model on the person's own machine.
 */
import { askedToWait, errorCodes, errorStatus, providerSaid } from "./provider-error.ts";

export type FailureKind =
  | "busy"
  | "fault"
  | "unreachable"
  | "untrusted"
  | "credit"
  | "key"
  | "request"
  | "timeout"
  | "broken"
  | "declined"
  | "limit"
  | "other";

type Next = {
  /** The same model may be asked again, after a wait. */
  again: boolean;
  /** The project's second model may take over. */
  second: boolean;
  /** The provider may charge for it, so it counts against the owner's limits. */
  billed: boolean;
};

const NEXT: Record<FailureKind, Next> = {
  /** Too many requests, or overloaded. */
  busy: { again: true, second: true, billed: false },
  /** An error of the provider's own in place of an answer. Their guides say to wait and ask again. */
  fault: { again: true, second: true, billed: false },
  /** There was no connection, so nothing was sent. */
  unreachable: { again: true, second: true, billed: false },
  /** Its certificate cannot be trusted, so nothing was sent. */
  untrusted: { again: false, second: true, billed: false },
  /** Out of credit, or at a spending limit. */
  credit: { again: false, second: true, billed: false },
  /** The key is wrong, or may not do this. Another model would only hide it. */
  key: { again: false, second: false, billed: false },
  /** The request is not one this provider takes. */
  request: { again: false, second: false, billed: false },
  /** The provider gave up on a request it was working on. */
  timeout: { again: false, second: false, billed: true },
  /** The reply broke off, or never came. */
  broken: { again: false, second: false, billed: true },
  /** The model would not answer. That is not taken to another one. */
  declined: { again: false, second: false, billed: true },
  /** The project's own daily limit stopped it before it was sent. */
  limit: { again: false, second: false, billed: false },
  /** Not the provider's doing: a stop, a bug. */
  other: { again: false, second: false, billed: true },
};

/** Why a model gave no answer. `cause` is the connection's own error, when there is one. */
export class ProviderFailure extends Error {
  readonly kind: FailureKind;
  /** Something the person must be told with it (`second-model.ts`). */
  note?: string;
  constructor(kind: FailureKind, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.kind = kind;
  }
}

/** Only created for an HTTP refusal before the provider response is streamed. */
export class ProviderRefusal extends ProviderFailure {
  readonly status: number;
  readonly retryAfter: string | null;
  constructor(message: string, response: Response, body?: unknown) {
    super(refusalKind(response.status, errorCodes(body), message), message);
    this.status = response.status;
    // "Do not try again" is a wait that never ends.
    this.retryAfter =
      response.headers.get("x-should-retry") === "false"
        ? "never"
        : (response.headers.get("retry-after") ?? askedToWait(body));
  }
}

export const failureOf = (error: unknown): FailureKind =>
  error instanceof ProviderFailure ? error.kind : "other";

export const nextFor = (error: unknown): Next => NEXT[failureOf(error)];

/** OpenAI's and Anthropic's names for an account that cannot pay. */
const CREDIT_CODES = new Set([
  "insufficient_quota",
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "api_key_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
  "enforced_spend_limit_reached",
  "billing_error",
]);
/** xAI says it only in words, and so does Anthropic with a 400. */
const CREDIT_WORDS =
  /credit balance|\b(any|more|available) credits|spend(ing)? limit|API usage limits/i;

function refusalKind(status: number, codes: string[], said: string): FailureKind {
  if (status === 402 || codes.some((code) => CREDIT_CODES.has(code))) return "credit";
  if ([400, 403, 429].includes(status) && CREDIT_WORDS.test(said)) return "credit";
  if ([429, 503, 529].includes(status)) return "busy";
  if ([408, 504, 524].includes(status)) return "timeout";
  if (status === 401 || status === 403) return "key";
  return status >= 500 ? "fault" : "request";
}

/** Error types Anthropic sends in a stream, as the HTTP status they stand for. */
const STATUS_OF: Record<string, number> = {
  invalid_request_error: 400,
  authentication_error: 401,
  billing_error: 402,
  permission_error: 403,
  not_found_error: 404,
  request_too_large: 413,
  rate_limit_error: 429,
  api_error: 500,
  timeout_error: 504,
  overloaded_error: 529,
};

/** Who answers, as a sentence names it, and what is known about its replies. */
export type Replier = {
  who: string;
  /** Every whole reply says that it is over. */
  marksEnd: boolean;
  /** Nobody pays for its replies. */
  free?: boolean;
  /** It is OpenRouter, which says what a reply cost and which model it picked. */
  openRouter?: boolean;
  /** The key it was sent, which no message may show, even if it echoes it. */
  key?: string;
};

const mayCharge = ({ free }: Replier) => (free ? "" : " It may still charge for that step.");

/**
 * An error sent inside a reply, after the provider had answered 200. One that comes
 * before anything else stands in place of the reply, like an HTTP status would.
 */
export function errorInReply(from: Replier, body: unknown, begun: boolean): ProviderFailure {
  const words = providerSaid(body);
  const said = (from.key ? words.replaceAll(from.key, "[key]") : words)
    .slice(0, 240)
    .replace(/[.!?…]?$/, ".");
  const codes = errorCodes(body);
  const status = errorStatus(body) ?? codes.map((code) => STATUS_OF[code]).find(Boolean);
  if (!begun && status)
    return new ProviderFailure(
      refusalKind(status, codes, said),
      `${from.who} refused the request (${status}): ${said}`,
    );
  return new ProviderFailure("broken", `${from.who} stopped partway: ${said}${mayCharge(from)}`);
}

/** The connection was lost while a reply was on its way, or the reply stopped without its end. */
export const replyLost = (from: Replier, cause?: unknown) =>
  new ProviderFailure(
    "broken",
    `The connection to ${from.who} was lost before its reply was finished.${mayCharge(from)}`,
    cause,
  );
