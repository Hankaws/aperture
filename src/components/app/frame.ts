/**
 * The boxes of the signed-in frame. `AppShell` is made of them, and `PageFrame`
 * turns a page that is already open into them, so both look the same.
 */
export const FRAME = {
  /**
   * The window's height and no more, whatever is inside. A taller page scrolls as a whole, and
   * the editor or the chat slides out of the window with its bars.
   */
  window: "relative flex h-dvh overflow-clip bg-bg text-fg",
  /** Beside the sidebar: the phone's top bar over the page. */
  column: "flex min-w-0 flex-1 flex-col",
  /** The page, scrolling in the frame. */
  page: "relative min-h-0 flex-1 overflow-y-auto",
} as const;
