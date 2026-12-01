/**
 * Where Tab goes inside a modal dialog (WAI-ARIA dialog pattern): past the
 * last control it wraps to the first, before the first to the last, and from
 * anywhere outside it comes back in. Null leaves the browser's own step,
 * which already stays inside. -1 means the dialog has nothing to focus, so it
 * takes focus itself.
 */
export function trapTarget(count: number, index: number, backwards: boolean): number | null {
  if (count <= 0) return -1;
  if (index < 0) return backwards ? count - 1 : 0;
  if (backwards && index === 0) return count - 1;
  if (!backwards && index === count - 1) return 0;
  return null;
}

/** What Tab can reach, in document order; the caller drops what is hidden or disabled. */
export const FOCUSABLE =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
