/**
 * Which item of a menu a key moves to, the way a menu works for a keyboard
 * (WAI-ARIA menu pattern): arrows step and wrap, Home and End jump to the
 * ends. Null for any other key, which the menu leaves alone.
 */
export function menuKeyTarget(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === "ArrowDown") return (index + 1 + count) % count;
  if (key === "ArrowUp") return index < 0 ? count - 1 : (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
