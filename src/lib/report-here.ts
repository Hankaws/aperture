import { version } from "../../package.json";
import { reportUrl, type Problem } from "./report-problem";

/** `reportUrl` with this version, page and browser filled in. Only for the browser. */
export const reportFromHere = (error?: Problem["error"]) =>
  reportUrl({ version, path: window.location.pathname, browser: navigator.userAgent, error });
