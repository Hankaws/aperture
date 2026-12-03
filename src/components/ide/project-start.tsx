import { useIdeUi } from "@/lib/ui-store";
import { useWorkspace } from "@/lib/workspace/store";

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
