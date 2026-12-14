/**
 * "Skip to content", the first thing Tab reaches on every page: it moves focus to the page's
 * <main>, past the navigation. Hidden until it has focus. Every page has one <main>; on one
 * without, the link does nothing.
 */
export function SkipLink() {
  return (
    <a
      href="#main"
      onClick={(event) => {
        const main = document.querySelector("main");
        if (!main) return;
        event.preventDefault();
        // Focusable from script only, so Tab does not stop on the whole page.
        if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
        main.focus();
      }}
      className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:border focus:border-border focus:bg-bg focus:px-3 focus:py-2 focus:text-sm focus:text-fg focus:shadow-[var(--shadow-float)]"
    >
      Skip to content
    </a>
  );
}
