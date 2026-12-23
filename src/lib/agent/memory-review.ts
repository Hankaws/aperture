import type { MemoryNote } from "./project-memory.ts";

export function normalizeMemory(text: string): string {
  return text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export type MemoryReview = {
  first: string;
  second: string;
  kind: "duplicate" | "possible-conflict";
};

// Only flag exact duplicates and explicit opposing statements. Never mutate notes.
export function reviewMemory(notes: MemoryNote[]): MemoryReview[] {
  const findings: MemoryReview[] = [];
  const enabled = notes.filter((n) => n.enabled);
  for (let i = 0; i < enabled.length; i++) {
    const a = enabled[i]!;
    const left = normalizeMemory(a.text);
    for (const b of enabled.slice(i + 1)) {
      const right = normalizeMemory(b.text);
      if (left === right) {
        findings.push({ first: a.id, second: b.id, kind: "duplicate" });
      } else if (a.kind === b.kind && (a.kind === "Decision" || a.kind === "Convention")) {
        const positive = (s: string) => s.replace(/[.!]$/, "");
        const negative = (s: string) => /^(?:do not|never) (.+)$/.exec(positive(s))?.[1];
        if (negative(left) === positive(right) || negative(right) === positive(left))
          findings.push({ first: a.id, second: b.id, kind: "possible-conflict" });
      }
    }
  }
  return findings;
}
