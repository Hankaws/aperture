/** What a part of a page says that was still on its way when the person went somewhere else. */
export const LEFT = "This page was left before it had loaded.";

/** The next page has this long to come. After that the person has stayed after all. */
export const LEAVING_MS = 10_000;

/**
 * Firefox and Safari stop what a page is still loading as soon as the person goes somewhere else, and the page hears
 * of it as a file that is missing. For a missing file the router and the error screen load the page again, and that
 * would take the person back from where they are going. So such an error gets its own name before either of them sees
 * it: the build tells of every part that fails to load, first of all, in `vite:preloadError`.
 */
export function nameWhatLeavingStops(
  page: EventTarget,
  { now = () => performance.now(), reload = () => window.location.reload() } = {},
): void {
  let left = Number.NEGATIVE_INFINITY;
  let stopped = false;
  page.addEventListener("beforeunload", () => {
    left = now();
  });
  page.addEventListener("vite:preloadError", (event) => {
    const error = (event as Event & { payload?: unknown }).payload;
    if (now() - left >= LEAVING_MS || !(error instanceof Error)) return;
    error.message = LEFT;
    stopped = true;
    waitWith(error);
  });
  // Back again, just as it was: without the parts that were stopped. A page that is shown for the first time says
  // so too, once it has loaded, and the person may have gone on before that.
  page.addEventListener("pageshow", (event) => {
    if (!(event as PageTransitionEvent).persisted) return;
    left = Number.NEGATIVE_INFINITY;
    if (stopped) reload();
  });
}

/**
 * React waits for whatever is thrown with a `then`, and leaves the screen as it is meanwhile. An error it would show
 * at once, in place of the page. So this one can be waited for until the next page should have come.
 */
function waitWith(error: Error & { then?: Promise<void>["then"] }): void {
  const wait = new Promise<void>((over) => {
    setTimeout(() => {
      delete error.then;
      over();
    }, LEAVING_MS);
  });
  error.then = wait.then.bind(wait);
}
