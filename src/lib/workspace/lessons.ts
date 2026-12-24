/** One lesson per Composer turn, kept in the project so the next run can follow it. */

export const LESSONS_PATH = ".aperture/lessons.md";
const MAX_LESSONS = 12;

export type LessonScore = "up" | "down";

type Lesson = { id: string; score: LessonScore; line: string };

function parseLessons(text: string): Lesson[] {
  const lessons: Lesson[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const mark = /^<!-- lesson (\S+) (up|down) -->$/.exec(lines[i]?.trim() ?? "");
    if (!mark) continue;
    const body = lines[i + 1]?.trim() ?? "";
    if (!body.startsWith("- ")) continue;
    lessons.push({ id: mark[1]!, score: mark[2] as LessonScore, line: body.slice(2).trim() });
  }
  return lessons;
}

function renderLessons(lessons: Lesson[]): string {
  const body = lessons
    .map((lesson) => `<!-- lesson ${lesson.id} ${lesson.score} -->\n- ${lesson.line}`)
    .join("\n\n");
  return `# Lessons\n\n${body}\n`;
}

export function upsertLesson(text: string, id: string, score: LessonScore, line: string): string {
  const clean = line.replace(/\s+/g, " ").trim().slice(0, 240);
  const lessons = parseLessons(text).filter((lesson) => lesson.id !== id);
  lessons.push({ id, score, line: clean });
  return renderLessons(lessons.slice(-MAX_LESSONS));
}

export function removeLesson(text: string, id: string): string {
  const lessons = parseLessons(text).filter((lesson) => lesson.id !== id);
  if (lessons.length === 0) return "";
  return renderLessons(lessons);
}

export function lessonAfterKeep(
  lessonsText: string,
  detail: string | null | undefined,
  id: string,
  opts: { keepingLessons: boolean; alreadyPending: boolean },
): { id: string; path: string; oldText: string; newText: string; description: string } | null {
  if (opts.keepingLessons || opts.alreadyPending || !detail) return null;
  return lessonEditForFailure(lessonsText, detail, id);
}

export function ruleFromFailure(detail: string): string | null {
  const line = detail.replace(/\s+/g, " ").trim();
  if (line.length < 8) return null;
  const lower = line.toLowerCase();
  if (/type error|types failed|is not assignable|cannot find name/.test(lower)) {
    return "Match the declared type before you stage.";
  }
  if (/renders blank|did not finish loading/.test(lower)) {
    return "Do not stage a page that renders blank or fails to load.";
  }
  if (/npm run|tests? fail/.test(lower)) {
    return "Run the tests and fix a new failure before you call it done.";
  }
  if (/import|cannot find module|failed to resolve/.test(lower)) {
    return "Only import a file that exists in this project.";
  }
  if (/parse|syntax|unexpected token/.test(lower)) {
    return "Make the file parse before you stage it.";
  }
  return "Fix the failing check before you stage, and do not call it done while it is red.";
}

/**
 * What the next run should remember from a piece of work: the rule, and the
 * failure itself. The same failure is one lesson. A different one is kept.
 */
export function lessonLine(detail: string): string | null {
  const specific = detail.replace(/\s+/g, " ").trim();
  const rule = ruleFromFailure(specific);
  if (!rule) return null;
  const bit = specific.slice(0, 160);
  if (bit.toLowerCase() === rule.toLowerCase()) return rule;
  return `${rule} Last time: ${bit}`.slice(0, 240);
}

export function lessonEditForFailure(
  lessonsText: string,
  detail: string,
  id: string,
): { id: string; path: string; oldText: string; newText: string; description: string } | null {
  const line = lessonLine(detail);
  if (!line) return null;
  const covered = lessonsForPrompt(lessonsText).toLowerCase();
  const specific = detail.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 48);
  if (specific.length >= 8 && covered.includes(specific)) return null;
  return {
    id,
    path: LESSONS_PATH,
    oldText: lessonsText,
    newText: upsertLesson(lessonsText, id, "down", line),
    description: "Remember this from the check",
  };
}

/** Bullets only. The markers stay in the file so a lesson can be removed later. */
export function lessonsForPrompt(text: string): string {
  return parseLessons(text)
    .map((lesson) => `- ${lesson.line}`)
    .join("\n");
}

export type ObservationMessage = {
  id: string;
  role: string;
  lesson?: LessonScore;
  verify?: { status: string; detail: string } | null;
};

function coveredByLessons(texts: string[], line: string): boolean {
  const needle = line.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 48);
  if (needle.length < 8) return false;
  const blob = texts
    .map((text) => lessonsForPrompt(text))
    .join("\n")
    .toLowerCase();
  return blob.includes(needle);
}

/**
 * Recent misses and failed checks. Worked lessons stay in the lessons file.
 * A failure already written, or already staged on .aperture/lessons.md, is left out.
 */
export function formatObservations(
  messages: ObservationMessage[],
  lessonsText: string,
  pendingLessons: string[] = [],
): string {
  const byId = new Map(parseLessons(lessonsText).map((lesson) => [lesson.id, lesson]));
  const known = [lessonsText, ...pendingLessons];
  const lines: string[] = [];
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const lesson = message.lesson ? byId.get(message.id) : undefined;
    if (lesson?.score === "down") lines.push(`- missed: ${lesson.line}`);
    const detail =
      message.verify?.status === "failed" ? message.verify.detail.replace(/\s+/g, " ").trim() : "";
    const rule = detail ? ruleFromFailure(detail) : null;
    if (detail && !coveredByLessons(known, detail) && !(rule && coveredByLessons(known, rule))) {
      lines.push(`- checks failed: ${detail.slice(0, 180)}`);
    }
  }
  const recent = lines.slice(-8);
  if (recent.length === 0) return "";
  return [
    "Observations from earlier turns. If a line below is not already in the lessons, propose one search/replace that adds it to .aperture/lessons.md. If it is already there, follow it and do not add it again.",
    ...recent,
  ].join("\n");
}

export type StandingRule = { id: string; line: string };

const STANDING_KEY = "aperture-standing";
const MAX_STANDING = 8;
const standingListeners = new Set<() => void>();

export function normalizeStanding(raw: unknown): StandingRule[] {
  if (!Array.isArray(raw)) return [];
  const out: StandingRule[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim().slice(0, 80) : "";
    const line =
      typeof rec.line === "string" ? rec.line.replace(/\s+/g, " ").trim().slice(0, 240) : "";
    if (!id || line.length < 8) continue;
    if (out.some((rule) => rule.id === id || rule.line.toLowerCase() === line.toLowerCase()))
      continue;
    out.push({ id, line });
  }
  return out.slice(-MAX_STANDING);
}

export function upsertStanding(rules: StandingRule[], id: string, line: string): StandingRule[] {
  const clean = line.replace(/\s+/g, " ").trim().slice(0, 240);
  if (!id.trim() || clean.length < 8) return rules;
  const next = rules.filter(
    (rule) => rule.id !== id && rule.line.toLowerCase() !== clean.toLowerCase(),
  );
  next.push({ id, line: clean });
  return next.slice(-MAX_STANDING);
}

export function dropStanding(rules: StandingRule[], id: string): StandingRule[] {
  return rules.filter((rule) => rule.id !== id);
}

export function standingForPrompt(rules: StandingRule[]): string {
  return rules.map((rule) => `- ${rule.line}`).join("\n");
}

/**
 * A rule the person just stated, or null when the message is a task. Kept in
 * this browser only (`saveStanding`). It is not written to the account.
 */
export function ruleFromUser(text: string): string | null {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length < 8 || line.length > 400) return null;
  const remembered = /^(?:please\s+)?remember(?:\s+that)?\s*[:,]?\s+(.+)$/i.exec(line);
  const body = remembered?.[1] ?? line;
  const teaches =
    remembered !== null ||
    /^(?:always|never|do not|don't|from now on)\b/i.test(line) ||
    /^(?:we|i) (?:always|never|prefer)\b/i.test(line);
  if (!teaches) return null;
  const clean = body
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!]+$/, "");
  if (clean.length < 8) return null;
  return clean.slice(0, 240);
}

/** Stable id for a rule, so saying it again replaces the same line. */
export function ruleId(line: string): string {
  let hash = 0;
  const text = line.toLowerCase();
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) >>> 0;
  return `user_${hash.toString(16)}`;
}

const MAX_REFUSALS = 8;

/** One line the next run must read: what was proposed, and that the user did not keep it. */
export function refusalLine(path: string, description: string): string {
  const where = path.replace(/\s+/g, " ").trim().slice(0, 180);
  const what = description.replace(/\s+/g, " ").trim().slice(0, 160);
  if (!where || what.length < 4) return "";
  return `Do not repeat this. The user did not keep ${where}: ${what}.`;
}

/** One line the next run must read: what was applied, so a later change can follow it. */
export function keptLine(path: string, description: string): string {
  const where = path.replace(/\s+/g, " ").trim().slice(0, 180);
  const what = description.replace(/\s+/g, " ").trim().slice(0, 160);
  if (!where || what.length < 4) return "";
  return `The user kept ${where}: ${what}.`;
}

export function rememberRefusal(lines: string[], line: string): string[] {
  const clean = line.replace(/\s+/g, " ").trim().slice(0, 240);
  if (clean.length < 12) return lines;
  const needle = clean.toLowerCase().slice(0, 48);
  if (lines.some((row) => row.toLowerCase().includes(needle))) return lines;
  return [...lines, clean].slice(-MAX_REFUSALS);
}

export function refusalsForPrompt(lines: string[]): string {
  return lines
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length >= 12)
    .slice(-MAX_REFUSALS)
    .map((line) => `- ${line}`)
    .join("\n");
}

export type Spot = {
  file: string | null;
  line: number | null;
  check: string | null;
  element: string | null;
};

/** Where the user is right now, so the next suggestion starts there. */
export function formatSpot(spot: Spot | null | undefined): string {
  if (!spot) return "";
  const lines: string[] = [];
  const file = spot.file?.replace(/\s+/g, " ").trim().slice(0, 180);
  if (file) lines.push(`- file: ${file}`);
  if (spot.line && spot.line > 0) lines.push(`- line: ${Math.floor(spot.line)}`);
  const check = spot.check?.replace(/\s+/g, " ").trim().slice(0, 180);
  if (check) lines.push(`- last check: ${check}`);
  const element = spot.element?.replace(/\s+/g, " ").trim().slice(0, 180);
  if (element) lines.push(`- last element: ${element}`);
  if (lines.length === 0) return "";
  return `Start from where the user is, not from the whole repo:\n${lines.join("\n")}`;
}

/** The last thing the user did, so a follow-up does not start from the old diff. */
export function formatUserMove(move: {
  path?: string | null;
  line?: number | null;
  lineText?: string | null;
  typed?: string[];
  dismissed?: string[];
  /** What they decided about writes through connected tools (`mcp/call.ts`). */
  tools?: string[];
}): string {
  const lines: string[] = [];
  const path = move.path?.replace(/\s+/g, " ").trim().slice(0, 180);
  const line = move.line && move.line > 0 ? Math.floor(move.line) : 0;
  const text = move.lineText?.replace(/\s+/g, " ").trim().slice(0, 120);
  if (path && line)
    lines.push(text ? `- cursor at ${path}:${line} — ${text}` : `- cursor at ${path}:${line}`);
  for (const file of (move.typed ?? []).slice(0, 4)) {
    const clean = file.replace(/\s+/g, " ").trim().slice(0, 180);
    if (!clean) continue;
    lines.push(
      `- typed over the staged diff in ${clean}. The file content is theirs; do not restore the staged text.`,
    );
  }
  for (const note of (move.dismissed ?? []).slice(-2)) {
    const clean = note.replace(/\s+/g, " ").trim().slice(0, 180);
    if (clean.length < 8) continue;
    lines.push(`- dismissed: ${clean}`);
  }
  for (const decision of (move.tools ?? []).slice(-4)) lines.push(`- ${decision}`);
  if (lines.length === 0) return "";
  return `What the user just did:\n${lines.join("\n")}`;
}

export function readStanding(): StandingRule[] {
  if (typeof window === "undefined") return [];
  try {
    return normalizeStanding(JSON.parse(window.localStorage.getItem(STANDING_KEY) || "[]"));
  } catch {
    return [];
  }
}

function writeStanding(rules: StandingRule[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STANDING_KEY, JSON.stringify(rules));
  for (const listener of standingListeners) listener();
}

export function saveStanding(id: string, line: string) {
  writeStanding(upsertStanding(readStanding(), id, line));
}

export function clearStanding(id: string) {
  writeStanding(dropStanding(readStanding(), id));
}

export function subscribeStanding(listener: () => void) {
  standingListeners.add(listener);
  // Another tab may have changed them: they are read again at every send.
  window.addEventListener("storage", listener);
  return () => {
    standingListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
