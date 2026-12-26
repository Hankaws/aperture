/**
 * Where Tab goes inside a modal dialog (WAI-ARIA dialog pattern): to the next
 * control, past the last one to the first, before the first to the last, and
 * from anywhere outside back in. Every step is taken here, none is left to
 * the browser: unless a setting is on, Safari's own Tab passes over buttons
 * and links, and so goes on to a field behind the dialog. -1 means there is
 * nothing to focus.
 */
export function trapTarget(count: number, index: number, backwards: boolean): number {
  if (count <= 0) return -1;
  if (index < 0) return backwards ? count - 1 : 0;
  return (index + (backwards ? count - 1 : 1)) % count;
}

/** What Tab can reach, in document order; the caller drops what is hidden or passed over. */
export const FOCUSABLE =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), details > summary:first-of-type, iframe, [contenteditable="true"], [tabindex]';

/** What Tab passes over: a control that says so, and what a closed "details" holds back. */
export const PASSED_OVER =
  '[tabindex^="-"], details:not([open]) > :not(summary) *, details:not([open]) > :not(summary)';
