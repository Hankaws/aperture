/**
 * Whether a capped, scrolling box has more under its bottom edge, and what.
 * On a phone the check strip is capped at 44dvh and scrolls on its own; the
 * last row cut off at the edge was the only sign there was more. Pure, for
 * tests: `review-strip.tsx` measures and draws the hint.
 */

/** A row's top and bottom, in the same coordinates as the box's. */
export type Span = { top: number; bottom: number };

/** The scrolling box: where it shows on screen, and how far it has scrolled. */
export type ScrollBox = Span & { scrollTop: number; clientHeight: number; scrollHeight: number };

export type MoreBelow = { checks: number; files: number };

/** Pixels of slack: a box scrolled to within this of its end counts as at the end. */
const END_SLACK = 2;

/**
 * What is below the visible part of `box`, or null when nothing is (the box
 * does not scroll, or it is scrolled to the end). `cover` is the height the
 * hint itself covers at the bottom: a row under it counts as not yet seen.
 */
export function moreBelow(
  box: ScrollBox,
  checks: Span[],
  files: Span[],
  cover = 0,
): MoreBelow | null {
  if (box.scrollHeight - box.clientHeight <= END_SLACK) return null;
  if (box.scrollTop + box.clientHeight >= box.scrollHeight - END_SLACK) return null;
  const edge = box.bottom - cover;
  const below = (spans: Span[]) => spans.filter((span) => span.bottom > edge).length;
  return { checks: below(checks), files: below(files) };
}

/** The hint's words: the checks first, since they are what decides the change. */
export function moreBelowLabel(more: MoreBelow): string {
  if (more.checks > 0) return `${more.checks} more ${more.checks === 1 ? "check" : "checks"} below`;
  if (more.files > 0) return `${more.files} ${more.files === 1 ? "file" : "files"} below`;
  return "More below";
}
