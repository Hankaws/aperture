/**
 * "Report a problem": the address of a new issue in Aperture's public repository, with what a
 * repair needs filled in. GitHub gets the text when that page opens, and everybody can read it
 * once the person submits it there. So it holds what their screen shows and no more: keys are
 * hidden, and of the address only the page is kept.
 */
import { redactSecrets } from "./security/redact.ts";

const REPOSITORY = "https://github.com/Hankaws/aperture";
export const NEW_ISSUE = `${REPOSITORY}/issues/new`;

export type Problem = {
  version: string;
  /** Where in the site, such as "/app". */
  path: string;
  /** The browser, as it names itself. */
  browser: string;
  /** What an error screen shows; absent when the person tells it in their own words. */
  error?: { message: string; place: readonly string[] };
};

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

export function reportUrl({ version, path, browser, error }: Problem): string {
  // Backticks would end the block below, and outside it an "@name" would call somebody.
  const plain = (text: string, max: number) => oneLine(text, max).replaceAll("`", "'");
  const message = error && plain(redactSecrets(error.message), 300);
  const facts = [
    message && `Message: ${message}`,
    error?.place.length && `Where:   ${plain(error.place.join(", "), 300)}`,
    `Page:    /${path.split("/")[1] ?? ""}`,
    `Version: ${version}`,
    `Browser: ${plain(browser, 300)}`,
  ].filter(Boolean);
  const url = new URL(NEW_ISSUE);
  if (message) url.searchParams.set("title", oneLine(message, 80));
  url.searchParams.set(
    "body",
    `What did you do, and what happened?\n\n\n\nEverybody can read this. Please leave out keys, passwords and private code. A security problem belongs in a private report instead: ${REPOSITORY}/security/advisories/new\n\n\`\`\`\n${facts.join("\n")}\n\`\`\`\n`,
  );
  return url.href;
}
