/**
 * How the browser tests start Chromium. Every page carries Grok's branding
 * script, which these tests don't check. A test waits until a page has no request
 * open, so one slow answer from grok.com would fail it: here the name does not
 * resolve, and the request ends at once.
 */
export function testBrowserOptions() {
  return {
    ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
    args: ["--host-resolver-rules=MAP grok.com ~NOTFOUND"],
  };
}

/**
 * How many pixels the page is taller than its window. The editor's panels scroll, never the page:
 * that would take the editor's bars out of the window.
 */
export function pageOverflow(page) {
  return page.evaluate(() => {
    const { scrollHeight, clientHeight } = document.documentElement;
    return Math.max(0, scrollHeight - clientHeight);
  });
}
