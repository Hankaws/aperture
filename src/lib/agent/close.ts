/**
 * The last line of a reply is Aperture's, not the model's. A model may say
 * "done". A check that failed, or never ran, is not done.
 *
 * Where the server ran no check, the editor checks the staged change itself and says
 * under the reply how that went. "Not checked" above "all 5 checks passed" would be wrong.
 */
import type { VerifyReport } from "@/lib/workspace/types";

const CLAIMED_DONE =
  /(?:^|\n)\s*(?:done|all done|fixed|all fixed|that(?:'s| is) (?:it|done)|i(?:'ve| have) (?:fixed|done) (?:it|this))[.!]?\s*$/i;

/** Our line, or null where the server has nothing to say about the change. */
export function closeLine(
  verify: Pick<VerifyReport, "status" | "preexisting"> | null | undefined,
): string | null {
  if (!verify || verify.status === "not_run") return null;
  if (verify.status === "failed" && !verify.preexisting)
    return "Not done. A check is red, so Apply stays off.";
  return "Checked. Nothing new failed. Apply is yours.";
}

/** The model's text, without a trailing claim of done, then our line. */
export function replyClose(
  text: string,
  verify: Pick<VerifyReport, "status" | "preexisting"> | null | undefined,
): string {
  const close = closeLine(verify);
  const body = text.replace(CLAIMED_DONE, "").trim();
  if (close === null) return body || "The change is staged.";
  if (body === close || body.endsWith(`\n\n${close}`)) return body;
  return body ? `${body}\n\n${close}` : close;
}
