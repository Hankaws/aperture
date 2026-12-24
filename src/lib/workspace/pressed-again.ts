/** When a button that decides about a waiting change was last pressed. */
let last = -Infinity;

/**
 * Whether such a button is pressed right after another press: a double click, or a key held down. Once a change is
 * applied or rejected the next one that waits is on screen, with its button in the same place. Nobody has read it yet,
 * and the second press was not meant for it.
 *
 * It goes by when the press was made: a slow phone gets to the second one only once the first is dealt with.
 */
export function pressedAgain(now = window.event?.timeStamp ?? performance.now()): boolean {
  const again = now - last < 700;
  last = now;
  return again;
}
