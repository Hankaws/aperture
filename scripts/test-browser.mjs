/** The browser CI's tests drive. */
import { chromium } from "playwright";
import { isLoopback } from "./a11y-rules.mjs";

/**
 * Starts Chromium for a test of the site at `base`. When that is this computer, no other host is
 * found: every page asks grok.com for a script, and a page that waits for the answer never counts
 * as loaded. Set PW_CHROMIUM to use a browser binary that is already installed.
 */
export function launchTestBrowser(base) {
  return chromium.launch({
    args: isLoopback(base)
      ? ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]
      : [],
    ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
  });
}
