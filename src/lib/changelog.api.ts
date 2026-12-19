import { createServerFn } from "@tanstack/react-start";
import { changelogInput } from "@/lib/security/inputs";
import type { ChangelogView } from "@/lib/changelog";

/** How many releases /changelog shows before "Show all". */
export const CHANGELOG_RECENT = 12;

/**
 * CHANGELOG.md, parsed on the server for /changelog: the newest releases, or all of them. The
 * file (over 200 KB, and longer with every release) and its parser stay on the server; the page
 * gets only the sections it shows.
 */
export const readChangelog = createServerFn({ method: "GET" })
  .validator(changelogInput)
  .handler(async ({ data }): Promise<ChangelogView> => {
    const [{ default: source }, { parseChangelog, recentSections }] = await Promise.all([
      import("../../CHANGELOG.md?raw"),
      import("@/lib/changelog"),
    ]);
    return recentSections(parseChangelog(source), data.all ? Infinity : CHANGELOG_RECENT);
  });
