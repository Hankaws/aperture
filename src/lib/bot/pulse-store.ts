import { create } from "zustand";
import type { NeedRow, Pulse } from "./board";

/** The last pulse, kept in this browser so the dot shows at once on every page. */
const KEY = "aperture-bots-pulse";

type PulseState = {
  pulse: Pulse | null;
  /** When it was read (ms); 0 when never. */
  at: number;
  /** Pull requests waiting, and refused runs. The editor adds its own. */
  rows: NeedRow[];
  set: (pulse: Pulse, rows?: NeedRow[]) => void;
  /** Reads this browser's copy, once the page is on screen (never while rendering, so it hydrates the same). */
  hydrate: () => void;
};

function read(): { pulse: Pulse | null; at: number; rows: NeedRow[] } {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as {
      pulse?: Pulse;
      at?: number;
      rows?: NeedRow[];
    } | null;
    const p = raw?.pulse;
    const rows = Array.isArray(raw?.rows)
      ? raw.rows.filter(
          (row) =>
            typeof row?.id === "string" &&
            typeof row.title === "string" &&
            typeof row.line === "string" &&
            typeof row.href === "string",
        )
      : [];
    if (
      p &&
      Number.isInteger(p.working) &&
      Number.isInteger(p.needs) &&
      typeof raw?.at === "number"
    )
      return { pulse: { working: p.working, needs: p.needs }, at: raw.at, rows };
  } catch {
    // Storage blocked or garbled: none.
  }
  return { pulse: null, at: 0, rows: [] };
}

/** What the team's bots are up to, for the dot on the sidebar's Bots (`board.ts`). */
export const usePulse = create<PulseState>((set, get) => ({
  pulse: null,
  at: 0,
  rows: [],
  hydrate: () => {
    if (get().at === 0) set(read());
  },
  set: (pulse, rows) => {
    const at = Date.now();
    const next = rows ?? get().rows;
    try {
      window.localStorage.setItem(KEY, JSON.stringify({ pulse, at, rows: next }));
    } catch {
      // Storage blocked: for this page.
    }
    set({ pulse, at, rows: next });
  },
}));
