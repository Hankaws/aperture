import { createFileRoute, redirect } from "@tanstack/react-router";

// Keep old bookmarks working without mounting a commercial page.
export const Route = createFileRoute("/team")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
