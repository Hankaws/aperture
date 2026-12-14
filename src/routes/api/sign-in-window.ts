import { createFileRoute } from "@tanstack/react-router";
import { handleAuthPopupRequest } from "@/lib/auth/popup.server";
import { SignInWindow } from "@/lib/auth/sign-in-window";

/**
 * The deployed site's sign-in window (see `@/lib/auth/sign-in-window`): starts
 * Google or X sign-in and 302s to the broker, then finishes with a tiny page that
 * tells the opener and closes. Server handler only, so the app shell never paints
 * in the window. The session stays an HttpOnly cookie; the page never carries it.
 * The live preview keeps using `/auth/popup` from the Vite plugin.
 */
export const Route = createFileRoute("/api/sign-in-window")({
  server: {
    handlers: {
      GET: ({ request }) =>
        handleAuthPopupRequest(request, { selfPath: SignInWindow.PATH, includeToken: false }),
    },
  },
});
