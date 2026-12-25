/**
 * What to say when signing in cannot even start, before Google or X was asked. `error` is what
 * Better Auth's client answers, or what was thrown on the way.
 */
export function signInProblem(error: unknown): string {
  // What fetch throws when no answer came at all.
  if (error instanceof TypeError)
    return "Aperture did not answer. Check your connection and try again.";
  const { status = 0, message } = (error ?? {}) as { status?: number; message?: string };
  if (status === 429) return "Too many sign-ins at this moment. Try again in ten seconds.";
  if (status >= 500) return "Aperture can't sign anybody in right now. Try again in a few minutes.";
  return message || "That sign-in didn't start. Try again.";
}
