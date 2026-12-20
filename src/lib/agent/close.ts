/**
 * The last line of a reply is Aperture's, not the model's. A model may say
 * "done". A check that failed, or never ran, is not done.
 */
import type { VerifyReport } from "@/lib/workspace/types";

const CLAIMED_DONE =
  /(?:^|\n)\s*(?:done|all done|fixed|all fixed|that(?:'s| is) (?:it|done)|i(?:'ve| have) (?:fixed|done) (?:it|this))[.!]?\s*$/i;

export function closeLine(verify: Pick<VerifyReport, "status"> | null | undefined): string {
  if (!verify || verify.status === "not_run")
    return "Not checked. Aperture does not call this done.";
  if (verify.status === "failed") return "Not done. A check is red, so Apply stays off.";
  return "Checked. Nothing new failed. Apply is yours.";
}

/** The model's text, without a trailing claim of done, then our line. */
export function replyClose(
  text: string,
  verify: Pick<VerifyReport, "status"> | null | undefined,
): string {
  const close = closeLine(verify);
  const body = text.replace(CLAIMED_DONE, "").trim();
  if (body === close || body.endsWith(`\n\n${close}`)) return body;
  return body ? `${body}\n\n${close}` : close;
}
