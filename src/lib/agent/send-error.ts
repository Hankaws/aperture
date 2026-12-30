/** What a failed send says. */
import { isNetworkError, isSignedOut, wordsOf } from "../ask-server.ts";

/** The line a reply ends with when its stream closed before the turn's last word. */
export function cutOffLine(canRetry = false): string {
  const dropped = "The connection to the model dropped before the reply finished.";
  return canRetry ? `${dropped} Press Retry to carry on.` : `${dropped} Try again.`;
}

/** The line a reply ends with when the page that waited for it was reloaded or closed. */
export function closedLine(canRetry = false): string {
  const closed = "The page was reloaded or closed before this answer was finished.";
  return canRetry ? `${closed} Press Retry to ask again.` : `${closed} Ask again to go on.`;
}

/** The line a failed turn ends with. `canRetry`: the reply offers a Retry button. */
export function describeSendError(error: unknown, canRetry = false): string {
  if (canRetry && isNetworkError(error)) {
    return "Could not reach Aperture. Check your connection, then press Retry.";
  }
  if (isSignedOut(error) || (error instanceof Error && /unauthorized/i.test(error.message))) {
    return "Sign in to run Composer. Plans and API keys live on the account.";
  }
  return wordsOf(error, "Request failed");
}
