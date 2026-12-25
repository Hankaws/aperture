import { useIdeUi } from "@/lib/ui-store";
import { useWorkspace } from "@/lib/workspace/store";
import { projectFaceNow } from "@/lib/workspace/use-project-face";

function onPhone() {
  return window.matchMedia("(max-width: 767px)").matches;
}

/** A blank page, so a request to make a site has somewhere to land and a preview to show. */
const BLANK_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Site</title>
</head>
<body>
</body>
</html>
`;

/** What the chip sends. Replay has no recording of this, so the chip is not offered there. */
export const WEBSITE_ASK = "Make a website";

export function canStartWebsite(replay: boolean): boolean {
  return !replay;
}

/** Leave the empty start on a new page, with the preview open. The caller sends. */
export function beginWebsite() {
  useWorkspace.getState().loadProject("site", { "index.html": BLANK_PAGE });
  const phone = onPhone();
  useIdeUi.setState({
    sidebarOpen: true,
    chatOpen: true,
    designOpen: true,
    ...(phone ? { mobilePane: "agent" as const } : {}),
  });
}

/**
 * What is sent or attached with nothing open gets a project of its own. Behind the empty start the demo's
 * files are in memory, and it ran on those: files the person never saw, sent to their model. The recorded
 * demo stays on them, since its runs were made there.
 */
export function startProjectIfNone(replay: boolean, files?: Record<string, string>): boolean {
  if (replay || !projectFaceNow().fresh) return false;
  useWorkspace.getState().loadProject("untitled", files ?? { "README.md": "# Untitled\n" });
  useIdeUi.setState({
    chatOpen: true,
    // It has no page to show yet. The preview opens with the first one.
    previewAwaits: useWorkspace.getState().workspaceInstanceId,
    ...(onPhone() ? { mobilePane: "agent" as const } : {}),
  });
  return true;
}

/** Leave the empty start on the demo, with the file tree open. On a phone, Composer is the screen. */
export function tryDemo(seed?: string) {
  useWorkspace.getState().loadDemo();
  const phone = onPhone();
  useIdeUi.setState({
    sidebarOpen: true,
    chatOpen: true,
    ...(seed ? { composerSeed: seed } : {}),
    ...(phone ? { mobilePane: "agent" as const } : {}),
  });
}
