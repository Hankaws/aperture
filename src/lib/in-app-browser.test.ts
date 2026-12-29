import assert from "node:assert/strict";
import { test } from "node:test";
import { inAppBrowser } from "./in-app-browser.ts";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15";
const PIXEL = "Mozilla/5.0 (Linux; Android 15; Pixel 9";
const CHROME = "AppleWebKit/537.36 (KHTML, like Gecko)";

test("a window inside an app is recognised, with the app's name when it says so", () => {
  const windows: [string, string | null, "Safari" | "your browser"][] = [
    [`${IPHONE} (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.94`, "X", "Safari"],
    [
      `${IPHONE} (KHTML, like Gecko) Mobile/22F76 Instagram 380.0.0.28.93 (iPhone16,1; iOS 18_5; en_US)`,
      "Instagram",
      "Safari",
    ],
    [
      `${IPHONE} (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/512.0.0.44.72;FBBV/7]`,
      "Facebook",
      "Safari",
    ],
    [`${IPHONE} (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.31.75`, "LinkedIn", "Safari"],
    // Snapchat writes Safari's name behind its own.
    [
      `${IPHONE} (KHTML, like Gecko) Mobile/15E148 Snapchat/13.40.0.40 (like Safari/8621.2.5, panda)`,
      "Snapchat",
      "Safari",
    ],
    [`${IPHONE} (KHTML, like Gecko) Mobile/15E148`, null, "Safari"],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
      null,
      "Safari",
    ],
    [
      `${PIXEL} Build/BP1A.250505.005; wv) ${CHROME} Version/4.0 Chrome/137.0.7151.89 Mobile Safari/537.36 TwitterAndroid`,
      "X",
      "your browser",
    ],
    [
      `${PIXEL}; wv) ${CHROME} Version/4.0 Chrome/137.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/512.0.0.44.72;]`,
      "Facebook",
      "your browser",
    ],
    [
      `${PIXEL}; wv) ${CHROME} Version/4.0 Chrome/137.0.0.0 Mobile Safari/537.36`,
      null,
      "your browser",
    ],
  ];
  for (const [userAgent, app, browser] of windows)
    assert.deepEqual(inAppBrowser(userAgent), { app, browser }, userAgent);
});

test("a real browser is none, on a phone, a tablet and a computer", () => {
  const browsers = [
    `${IPHONE} (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1`,
    `${IPHONE} (KHTML, like Gecko) CriOS/137.0.7151.79 Mobile/15E148 Safari/604.1`,
    `${IPHONE} (KHTML, like Gecko) FxiOS/139.0 Mobile/15E148 Safari/605.1.15`,
    `${IPHONE} (KHTML, like Gecko) GSA/372.0.768 Mobile/15E148 Safari/604.1`,
    `${PIXEL}) ${CHROME} Chrome/137.0.0.0 Mobile Safari/537.36`,
    `${PIXEL}) ${CHROME} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`,
    "Mozilla/5.0 (Android 15; Mobile; rv:139.0) Gecko/139.0 Firefox/139.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:139.0) Gecko/20100101 Firefox/139.0",
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${CHROME} Chrome/137.0.0.0 Safari/537.36`,
    "",
  ];
  for (const userAgent of browsers) assert.equal(inAppBrowser(userAgent), null, userAgent);
});

test("opened from an iPhone's home screen, a page without a browser's name is no app's window", () => {
  const nameless = `${IPHONE} (KHTML, like Gecko) Mobile/15E148`;
  assert.equal(inAppBrowser(nameless, true), null);
  assert.deepEqual(inAppBrowser(`${nameless} Twitter for iPhone/10.94`, true), {
    app: "X",
    browser: "Safari",
  });
});
