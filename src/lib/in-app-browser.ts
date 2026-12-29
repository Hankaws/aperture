/**
 * Apps that open links in a browser window of their own, by what that window calls itself.
 * Google signs nobody in there (it answers `disallowed_useragent`), and the page is cut off
 * from the person's real browser, so the sign-in page says how to get there.
 */
const APPS: readonly (readonly [RegExp, string])[] = [
  [/\bInstagram\b/, "Instagram"],
  [/\bBarcelona\b/, "Threads"],
  [/\bFBAN\/Messenger|\bFB_IAB\/(?:MESSENGER|Orca)/i, "Messenger"],
  [/\bFB(?:AN|AV|_IAB)\//, "Facebook"],
  [/\bTwitter(?: for |Android)/, "X"],
  [/\bLinkedInApp\b/, "LinkedIn"],
  [/\bBytedanceWebview\b|\bmusical_ly|\btrill_/, "TikTok"],
  [/\bSnapchat\//, "Snapchat"],
  [/\bReddit\//, "Reddit"],
  [/\bPinterest\//, "Pinterest"],
  [/\bLine\//, "LINE"],
  [/\bMicroMessenger\//, "WeChat"],
];

export type InAppBrowser = {
  /** Null when the window does not say which app it belongs to. */
  app: string | null;
  /** What to open the page in instead. */
  browser: "Safari" | "your browser";
};

/**
 * The app whose own window this is, or null in a real browser. The Safari or Chrome sheet that
 * an app can open instead is a real browser too, and is not told apart from one.
 *
 * `standalone`: opened from the home screen, where an iPhone leaves the browser's name out.
 */
export function inAppBrowser(userAgent: string, standalone = false): InAppBrowser | null {
  const app = APPS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? null;
  const apple = /\((?:iPhone|iPad|iPod|Macintosh)\b/.test(userAgent);
  // Every real browser on an Apple device names Safari, and Android marks an app's window "wv".
  const nameless = apple
    ? !standalone && /\bAppleWebKit\//.test(userAgent) && !/\bSafari\//.test(userAgent)
    : /\(Linux; Android [^)]*; wv\)/.test(userAgent);
  if (!app && !nameless) return null;
  return { app, browser: apple ? "Safari" : "your browser" };
}
