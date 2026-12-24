/** A press as it began: which key, or where on the screen. */
type Press = { key?: string; x: number; y: number };

const MODIFIERS = ["Alt", "Control", "Meta", "Shift"];

/** The last press of a button that decides about a waiting change, and when it was made. */
let decided: Press | null = null;
let at = -Infinity;
/** The press that began last, and whether something else was pressed between that and `decided`. */
let latest: Press | null = null;
let elsewhere = false;

/** The same key, or as near as two taps of a finger. */
const same = (a: Press, b: Press) => a.key === b.key && Math.hypot(a.x - b.x, a.y - b.y) < 40;

function began(event: Event) {
  const { key, repeat, clientX: x = 0, clientY: y = 0 } = event as KeyboardEvent & PointerEvent;
  if (repeat || MODIFIERS.includes(key)) return;
  if (latest && decided && !same(latest, decided)) elsewhere = true;
  latest = { key, x, y };
}

if (typeof window !== "undefined")
  for (const type of ["pointerdown", "keydown"])
    window.addEventListener(type, began, { capture: true, passive: true });

/**
 * Whether such a button is pressed right after another press: a double click, or a key held down. Once a change is
 * applied or rejected the next one that waits is on screen, with its button in the same place. Nobody has read it yet,
 * and the second press was not meant for it. It was if something else was pressed in between, however quickly.
 *
 * It goes by when the press was made: a slow phone gets to the second one only once the first is dealt with.
 */
export function pressedAgain(now = window.event?.timeStamp ?? performance.now()): boolean {
  const again = now - at < 700 && !elsewhere;
  at = now;
  decided = latest ?? decided;
  latest = null;
  elsewhere = false;
  return again;
}
