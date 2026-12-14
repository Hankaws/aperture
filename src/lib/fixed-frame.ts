/**
 * The box a `position: fixed` element inside `el` is placed in: the window, unless an ancestor
 * has a transform, filter or containment (the phone menu slides in with one), which then is.
 * Menus that would be cut off by a scrolling panel are placed this way, from their button.
 */
export function fixedFrame(el: HTMLElement): {
  left: number;
  top: number;
  right: number;
  bottom: number;
} {
  for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
    const style = getComputedStyle(n);
    if (
      style.transform !== "none" ||
      style.filter !== "none" ||
      /paint|layout|strict|content/.test(style.contain)
    ) {
      const box = n.getBoundingClientRect();
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
    }
  }
  return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
}
