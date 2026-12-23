/**
 * A note to bring back, not a task and not a lesson.
 * "When this pull request merges, remind me about the tests" waits, then asks.
 * It does not do the thing.
 */

export type Note = { when: "merge"; about: string; number: number | null };

const ABOUT = "(.+?)";
const WHICH = "(?:this(?:\\s+pull\\s+request)?|#(\\d+))";
const WHEN_FIRST = new RegExp(
  `^(?:please\\s+)?when ${WHICH} merges,?\\s+remind me (?:about\\s+)?${ABOUT}[.!]?\\s*$`,
  "i",
);
const REMIND_FIRST = new RegExp(
  `^(?:please\\s+)?remind me (?:about\\s+)?${ABOUT} when ${WHICH} merges[.!]?\\s*$`,
  "i",
);

function aboutOf(raw: string): string | null {
  const about = raw.replace(/\s+/g, " ").replace(/[.!]+$/, "").trim();
  if (!about || about.length > 120 || about.includes("-->")) return null;
  return about;
}

/** The first line, when it is a note to raise later. A coding task is not one. */
export function noteOf(task: string): Note | null {
  const line = task.trim().split("\n")[0]!.trim();
  const when = WHEN_FIRST.exec(line);
  if (when) {
    const about = aboutOf(when[2] ?? "");
    if (!about) return null;
    const number = when[1] ? Number(when[1]) : null;
    return { when: "merge", about, number };
  }
  const remind = REMIND_FIRST.exec(line);
  if (!remind) return null;
  const about = aboutOf(remind[1] ?? "");
  if (!about) return null;
  const number = remind[2] ? Number(remind[2]) : null;
  return { when: "merge", about, number };
}

export function noteMarker(about: string, done = false): string {
  return done ? "<!-- aperture-note merge done -->" : `<!-- aperture-note merge: ${about} -->`;
}

export function noteAbout(body: string): string | null {
  if (body.includes(noteMarker("", true))) return null;
  const match = /<!-- aperture-note merge: (.+?) -->/.exec(body);
  const about = match?.[1]?.trim();
  return about || null;
}

/** Notes still waiting on this pull request. */
export function openNotes(comments: Array<{ id: number; body: string }>): Array<{ id: number; about: string }> {
  return comments.flatMap((c) => {
    const about = noteAbout(c.body);
    return about ? [{ id: c.id, about }] : [];
  });
}
