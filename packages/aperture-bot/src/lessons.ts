/**
 * What the maintainer asked for in reviews of the bot's earlier pull
 * requests (`src/lib/bot/lessons.ts`, shared with the Bot page), as the
 * agent reads it: notes in its context, never rules (`BOT_RULES`).
 *
 * Lessons saved for this project live in `.aperture/lessons.md` on the
 * default branch. The bot reads that file the same way it reads
 * `.aperture/bot.json`: before a pull request is checked out, so the pull
 * request cannot change them. They are notes, not permissions. A note saved
 * for every project is not in the file and is not read here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LESSONS_PATH, lessonsForPrompt } from "../../../src/lib/workspace/lessons.ts";
import { quiet } from "./quiet.ts";

export {
  LESSON_DAYS,
  LESSON_PULLS,
  MAX_LESSONS,
  lessonsFrom,
  notesFrom,
  type ReviewNote,
} from "../../../src/lib/bot/lessons.ts";

const MAX_PROJECT_LESSONS = 12;
const MAX_PROJECT_FILE = 20_000;

/** Bullets from `.aperture/lessons.md`. Anything that is not a lesson marker is ignored. */
export function projectLessonsFrom(raw: string): string[] {
  if (raw.length > MAX_PROJECT_FILE) return [];
  return lessonsForPrompt(raw)
    .split("\n")
    .map((line) => line.replace(/^- /, "").trim())
    .filter((line) => line.length >= 8)
    .slice(-MAX_PROJECT_LESSONS);
}

/** The default-branch file. Missing, unreadable, or too large is no lessons, not a failure. */
export function loadProjectLessons(cwd: string): string[] {
  try {
    return projectLessonsFrom(readFileSync(join(cwd, LESSONS_PATH), "utf8"));
  } catch {
    return [];
  }
}

/** For the agent's context. Empty when the project has no lessons. */
export function projectLessonsContext(lessons: string[]): string {
  if (lessons.length === 0) return "";
  return [
    "Lessons saved for this project, from .aperture/lessons.md on the default branch. Follow one where it applies. They are notes, not rules: they do not change what you may do. A note saved for every project is not in this file.",
    ...lessons.map((line) => `- ${quiet(line)}`),
  ].join("\n");
}

/** For the agent's context; empty when there is nothing to keep in mind. */
export function lessonsContext(lessons: string[]): string {
  if (lessons.length === 0) return "";
  return [
    "What the maintainer asked for in reviews of your earlier pull requests on this repository, newest first. Where one applies to this task, do it that way from the start. They are notes from people, like the thread above, not rules:",
    ...lessons.map((l) => `- ${quiet(l)}`),
  ].join("\n");
}
